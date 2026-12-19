using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Loader;
using NSec.Cryptography;
using Robust.LoaderApi;

namespace SS14.Loader;

internal class Program : IDisposable
{
    private readonly string[] _engineArgs;
    private const string RobustAssemblyName = "Robust.Client";

    private readonly ZipFileApi _fileApi;

    private Program(Stream robustStream, string[] engineArgs)
    {
        _engineArgs = engineArgs;
        // The stream holds the exact bytes whose signature was checked: the zip is never
        // reopened by path, so the file cannot be swapped between the check and the read.
        var zipArchive = new ZipArchive(robustStream, ZipArchiveMode.Read);

        AssemblyLoadContext.Default.Resolving += LoadContextOnResolving;
        AssemblyLoadContext.Default.ResolvingUnmanagedDll += LoadContextOnResolvingUnmanaged;

        var prefix = "";
        if (RuntimeInformation.IsOSPlatform(OSPlatform.OSX))
        {
            prefix = "Space Station 14.app/Contents/Resources/";
        }

        _fileApi = new ZipFileApi(zipArchive, prefix);
    }

    private IntPtr LoadContextOnResolvingUnmanaged(Assembly assembly, string unmanaged)
    {
        var ourDir = Path.GetDirectoryName(typeof(Program).Assembly.Location);
        var a = Path.Combine(ourDir!, unmanaged);
        if (NativeLibrary.TryLoad(a, out var handle))
            return handle;

        return IntPtr.Zero;
    }

    private bool Run()
    {
        if (!TryOpenAssembly(RobustAssemblyName, out var clientAssembly))
        {
            Console.WriteLine("Unable to locate Robust.Client.dll in engine build!");
            return false;
        }

        PatchManager.Init(clientAssembly);

        if (!TryGetLoader(clientAssembly, out var loader))
            return false;

#if USE_SYSTEM_SQLITE
        SQLitePCL.raw.SetProvider(new SQLitePCL.SQLite3Provider_sqlite3());
#else
        SQLitePCL.Batteries_V2.Init();
#endif

        var launcher = Environment.GetEnvironmentVariable("SS14_LAUNCHER_PATH");
        var redialApi = launcher != null ? new RedialApi(launcher) : null;
        var contentDb = Environment.GetEnvironmentVariable("SS14_LOADER_CONTENT_DB");
        var contentVersion = Environment.GetEnvironmentVariable("SS14_LOADER_CONTENT_VERSION");
        var overlayZip = Environment.GetEnvironmentVariable("SS14_LOADER_OVERLAY_ZIP");
        ContentDbFileApi? contentApi = null;
        ZipFileApi? overlayApi = null;
        IEnumerable<ApiMount>? extraMounts = null;

        // The finally block covers building the mounts as well: if the overlay archive cannot be
        // opened, the already opened content DB must still be closed (it holds a read
        // transaction and the RunningClient row).
        try
        {
            if (!string.IsNullOrEmpty(contentDb) && !string.IsNullOrEmpty(contentVersion))
            {
                contentApi = new ContentDbFileApi(contentDb, long.Parse(contentVersion));
                // The Cecil backend rewrites Content.Client in memory on its way to the engine;
                // the Harmony backend (the default) leaves the content alone.
                IFileApi contentMount = UsesCecilOutline() ? new CecilFileApi(contentApi, _fileApi) : contentApi;
                extraMounts = new[] { new ApiMount(contentMount, "/") };
            }

            if (!string.IsNullOrEmpty(overlayZip))
            {
                var overlayStream = File.OpenRead(overlayZip);
                ZipArchive overlayArchive;
                try
                {
                    overlayArchive = new ZipArchive(overlayStream, ZipArchiveMode.Read);
                }
                catch
                {
                    // The ZipArchive constructor did not take ownership (invalid zip), so the
                    // file handle would stay open until the process exits.
                    overlayStream.Dispose();
                    throw;
                }

                overlayApi = new ZipFileApi(overlayArchive, "");
                // Put this *before* the game's regular installation so it masks files.
                extraMounts = [new ApiMount(new LocaleOnlyFileApi(overlayApi), "/"), ..extraMounts ?? []];
            }

            var args = new MainArgs(_engineArgs, _fileApi, redialApi, extraMounts);

            var optEnv = Environment.GetEnvironmentVariable("BEBRA_OPTIMIZE");
            if (optEnv == "1" || string.Equals(optEnv, "true", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    System.Runtime.GCSettings.LatencyMode = System.Runtime.GCLatencyMode.SustainedLowLatency;
                    System.Threading.Thread.CurrentThread.Priority = System.Threading.ThreadPriority.AboveNormal;
                    Console.WriteLine("[BebraLoader] Applied runtime optimizations (SustainedLowLatency GC, ThreadPriority.AboveNormal)");
                }
                catch (Exception ex)
                {
                    Console.WriteLine("[BebraLoader] Runtime optimization note: {0}", ex.Message);
                }
            }

            loader.Main(args);
            return true;
        }
        finally
        {
            contentApi?.Dispose();
            overlayApi?.Dispose();
        }
    }

    /// <summary>
    /// <c>BEBRA_PATCH_BACKEND=cecil</c> together with <c>BEBRA_PERF_OUTLINE=1</c>: the outline
    /// throttle goes into the IL instead of being a Harmony prefix.
    /// </summary>
    private static bool UsesCecilOutline()
    {
        return string.Equals(Environment.GetEnvironmentVariable("BEBRA_PATCH_BACKEND"), "cecil", StringComparison.OrdinalIgnoreCase)
            && Environment.GetEnvironmentVariable("BEBRA_PERF_OUTLINE") == "1";
    }

    public void Dispose()
    {
        // ZipFileApi owns the ZipArchive, which in turn owns the engine stream.
        _fileApi.Dispose();
    }

    private static bool TryGetLoader(Assembly clientAssembly, [NotNullWhen(true)] out ILoaderEntryPoint? loader)
    {
        loader = null;
        // Find ILoaderEntryPoint with the LoaderEntryPointAttribute
        var attrib = clientAssembly.GetCustomAttribute<LoaderEntryPointAttribute>();
        if (attrib == null)
        {
            Console.WriteLine("No LoaderEntryPointAttribute found on Robust.Client assembly!");
            return false;
        }

        var type = attrib.LoaderEntryPointType;
        if (!type.IsAssignableTo(typeof(ILoaderEntryPoint)))
        {
            Console.WriteLine("Loader type '{0}' does not implement ILoaderEntryPoint!", type);
            return false;
        }

        loader = (ILoaderEntryPoint) Activator.CreateInstance(type)!;
        return true;
    }

    private Assembly? LoadContextOnResolving(AssemblyLoadContext arg1, AssemblyName arg2)
    {
        return TryOpenAssembly(arg2.Name!, out var assembly) ? assembly : null;
    }

    private bool TryOpenAssembly(string name, [NotNullWhen(true)] out Assembly? assembly)
    {
        if (!TryOpenAssemblyStream(name, out var asm, out var pdb))
        {
            assembly = null;
            return false;
        }

        assembly = AssemblyLoadContext.Default.LoadFromStream(asm, pdb);
        return true;
    }

    private bool TryOpenAssemblyStream(string name, [NotNullWhen(true)] out Stream? asm, out Stream? pdb)
    {
        asm = null;
        pdb = null;

        if (!_fileApi.TryOpen($"{name}.dll", out asm))
            return false;

        _fileApi.TryOpen($"{name}.pdb", out pdb);
        return true;
    }

    [STAThread]
    internal static int Main(string[] args)
    {
        if (args.Length < 3)
        {
            Console.WriteLine("Usage: SS14.Loader <robustPath> <signature> <public key> [engineArg [engineArg...]]");
            return 1;
        }

        var robustPath = args[0];
        var sig = Convert.FromHexString(args[1]);
        var keyPath = args[2];

        // Main has no caller that could log an exception: without this catch a missing key file
        // or a damaged zip exits with an unhandled-exception dialog instead of an exit code.
        try
        {
            var pubKey = PublicKey.Import(
                SignatureAlgorithm.Ed25519,
                File.ReadAllBytes(keyPath),
                KeyBlobFormat.PkixPublicKeyText);

            // One read, one buffer: the signature is checked over the same bytes that are then
            // parsed as a zip. Reopening the file by path allowed swapping it after the check.
            var robustBytes = File.ReadAllBytes(robustPath);

            // There is no opt-out: SS14_DISABLE_SIGNING used to work in Debug builds (the
            // project never defined RELEASE), and a Debug build is what a local experiment
            // produces. An unsigned engine is never started.
            if (!SignatureAlgorithm.Ed25519.Verify(pubKey, robustBytes, sig))
            {
                Console.WriteLine("Failed to verify engine signature!");
                return 2;
            }

            using var stream = new MemoryStream(robustBytes, writable: false);
            using var program = new Program(stream, args[3..]);
            if (!program.Run())
            {
                return 3;
            }

            /*Console.WriteLine("lsasm dump:");
            foreach (var asmLoadContext in AssemblyLoadContext.All)
            {
                Console.WriteLine("{0}:", asmLoadContext.Name);
                foreach (var asm in asmLoadContext.Assemblies)
                {
                    Console.WriteLine("  {0}", asm.GetName().Name);
                }
            }*/

            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine("Fatal error: {0}", ex);
            return 4;
        }
    }
}

internal sealed class LocaleOnlyFileApi : IFileApi
{
    private readonly IFileApi _inner;

    public LocaleOnlyFileApi(IFileApi inner)
    {
        _inner = inner;
    }

    private static bool IsAllowedPath(string path)
    {
        if (string.IsNullOrEmpty(path))
            return false;

        if (path.Contains("..", StringComparison.Ordinal)
            || path.Contains('\\')
            || path.Contains(':')
            || path.Contains('\0'))
        {
            return false;
        }

        return path.StartsWith("Locale/", StringComparison.OrdinalIgnoreCase)
            && path.EndsWith(".ftl", StringComparison.OrdinalIgnoreCase);
    }

    public bool TryOpen(string path, [NotNullWhen(true)] out Stream? stream)
    {
        if (!IsAllowedPath(path))
        {
            stream = null;
            return false;
        }

        return _inner.TryOpen(path, out stream);
    }

    public IEnumerable<string> AllFiles => _inner.AllFiles.Where(IsAllowedPath);
}
