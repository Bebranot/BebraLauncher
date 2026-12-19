using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Linq;
using Robust.LoaderApi;

namespace SS14.Loader;

internal sealed class RedialApi : IRedialApi
{
    // We have to reset these env vars to avoid leaking through state on redial.
    private static readonly string[] EnvVarsToClear = [
        // Robust config
        "ROBUST_AUTH_TOKEN",
        "ROBUST_AUTH_USERID",
        "ROBUST_AUTH_PUBKEY",
        "ROBUST_AUTH_SERVER",
        "ROBUST_AUTH_SERVERS",

        // Launcher config.
        "SS14_LOADER_CONTENT_DB",
        "SS14_LOADER_CONTENT_VERSION",
        "SS14_LOADER_OVERLAY_ZIP",
        "SS14_LOADER_PATCHES",
        "SS14_LOADER_PATCH_HASHES",
        "SS14_LOADER_CONTENT_POOL_SIZE",
        "SS14_DISABLE_SIGNING",
        "SS14_LAUNCHER_PATH",
        "SS14_LOG_CLIENT",
        "BEBRA_HWID_MODERN",
        "BEBRA_HWID_LEGACY",
        "BEBRA_PERF_OUTLINE",
        "BEBRA_PERF_STATUS_ICONS",
        "BEBRA_PATCH_BACKEND",
        "BEBRA_PRESENCE_FILE",
        "BEBRA_OPTIMIZE",
        "BEBRA_PATCH_LOG",

        // .NET config
        "DOTNET_ROOT",
        "DOTNET_MULTILEVEL_LOOKUP",
        "DOTNET_STARTUP_HOOKS",
        "CORECLR_ENABLE_PROFILING",
        "CORECLR_PROFILER",
        "CORECLR_PROFILER_PATH",
        "CORECLR_PROFILER_PATH_64",

        // .NET performance config.
        "DOTNET_TieredPGO",
        "DOTNET_TC_QuickJitForLoops",
        "DOTNET_ReadyToRun",
        "DOTNET_gcServer",
        "DOTNET_GCNoAffinitize",
        "DOTNET_GCRetainVM",
    ];

    private readonly string _launcher;

    public RedialApi(string launcher)
    {
        _launcher = launcher;
    }

    public void Redial(Uri uri, string text = "")
    {
        var reasonCommand = "R" + Convert.ToHexString(Encoding.UTF8.GetBytes(text));
        var connectCommand = "C" + Convert.ToHexString(Encoding.UTF8.GetBytes(uri.ToString()));

        var startInfo = new ProcessStartInfo
        {
            FileName = _launcher,
            UseShellExecute = false,
            ArgumentList =
            {
                "--commands",
                ":RedialWait",
                reasonCommand,
                connectCommand
            }
        };

        foreach (var envVar in EnvVarsToClear)
        {
            startInfo.EnvironmentVariables.Remove(envVar);
        }

        // The launcher is started and left alone: do not hold a handle for its whole lifetime.
        using var process = Process.Start(startInfo);
    }
}
