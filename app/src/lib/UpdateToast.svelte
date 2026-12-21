<script lang="ts">
  import { t } from "./i18n.svelte";
  import Icon from "./Icon.svelte";
  import { app } from "./store.svelte";

  const latestVersion = $derived(app.update?.latest?.version ?? "");
  const ready = $derived(app.update?.phase === "ready");
</script>

{#if app.updatePromptVisible && latestVersion}
  <aside class="update-toast" role="status" aria-live="polite">
    <div class="head">
      <span class="dot" aria-hidden="true"></span>
      <strong class="title">
        {t(ready ? "upd.promptReadyTitle" : "upd.promptTitle", { version: latestVersion })}
      </strong>
      <button
        class="x"
        type="button"
        aria-label={t("dialog.close")}
        onclick={() => app.dismissUpdatePrompt()}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
    <p class="body">{t("upd.promptBody")}</p>
    <div class="actions">
      <button class="primary" type="button" onclick={() => app.openUpdatesTab()}>
        {t("upd.promptOpen")}
      </button>
      <button class="later" type="button" onclick={() => app.dismissUpdatePrompt()}>
        {t("upd.promptLater")}
      </button>
    </div>
  </aside>
{/if}

<style>
  .update-toast {
    position: fixed;
    right: 14px;
    bottom: 14px;
    z-index: 26;
    width: min(360px, calc(100vw - 28px));
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    background: var(--popup);
    border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line));
    border-radius: 12px;
    box-shadow: var(--shadow);
    animation: pop-in 0.18s ease-out;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .dot {
    width: 8px;
    height: 8px;
    flex: none;
    border-radius: 50%;
    background: var(--accent);
  }
  .title {
    flex: 1;
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
  }
  .body {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--sub);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
  }
  .primary,
  .later {
    appearance: none;
    border-radius: 8px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid transparent;
  }
  .primary {
    background: var(--accent);
    color: #fff;
  }
  .primary:hover {
    filter: brightness(1.08);
  }
  .later {
    background: var(--tint);
    border-color: var(--line);
    color: var(--fg);
  }
  .later:hover {
    background: var(--tint-hover);
  }
  .x {
    appearance: none;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    color: var(--sub);
    display: grid;
  }
  .x:hover {
    color: var(--fg);
  }
</style>
