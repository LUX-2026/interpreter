<script lang="ts">
  // 快捷面板 · 设备组（票 47 / 票 07 / 快捷面板 §4.1.1）：输入 / 输出 / 中文声音 / 英文声音，与首页同源。
  // 运行关着仍可操作，组尾写「开运行后生效」；声音「更换」在原地展开该语言专属列表，不新开窗口。
  // 系统设备设反提醒（票 07）：与设备状态页同一判据、同一文案，会中打开面板也能看见并一键去改。
  import '../../styles/panel.css';
  import { t } from '$lib/i18n';
  import SelectField from '$lib/components/SelectField.svelte';
  import type { DefaultInputSnap, DeviceWarningDto } from '$lib/bindings';
  import { deviceChoices } from '$lib/devices/options';
  import FallbackNote from '$lib/devices/FallbackNote.svelte';
  import { deriveDeviceWarnings } from '$lib/status/deviceChecks';
  import Group from './Group.svelte';
  import { deviceHintVisible } from './panel-model';

  let {
    runEnabled,
    deviceTouched = false,
    inputName,
    outputName,
    inputs = [],
    outputs = [],
    mic = null,
    micUid = null,
    ttsOut = null,
    ttsOutUid = null,
    inUseInput = null,
    inUseOutput = null,
    warnings = [],
    defaultInput = null,
    onSetInput,
    onSetOutput,
    onFixWarnings,
  }: {
    runEnabled: boolean;
    /** 运行关着时改过设备（组尾提示）。 */
    deviceTouched?: boolean;
    inputName: string;
    outputName: string;
    inputs?: { name: string; uid?: string }[];
    outputs?: { name: string; uid?: string }[];
    mic?: string | null;
    micUid?: string | null;
    ttsOut?: string | null;
    ttsOutUid?: string | null;
    /** 后端按运行时规则解析出的实际设备名；已选设备掉线时显示。 */
    inUseInput?: string | null;
    inUseOutput?: string | null;
    /** 后端 `audio_devices_list.warnings`：只渲染明确判出的反常识组合，未知 code 丢弃。 */
    warnings?: readonly DeviceWarningDto[] | null;
    /** 默认输入被虚拟麦占用的快照：original === 'ready' 时提供一键恢复原输入。 */
    defaultInput?: DefaultInputSnap | null;
    onSetInput: (name: string | null, uid: string) => void;
    onSetOutput: (name: string | null, uid: string) => void;
    /** 「打开声音设置」或「恢复原输入」。 */
    onFixWarnings?: (action: string) => void;
  } = $props();

  const shownWarnings = $derived(deriveDeviceWarnings(warnings, defaultInput));
  const input = $derived(deviceChoices(inputs, mic, micUid));
  const output = $derived(deviceChoices(outputs, ttsOut, ttsOutUid));

  function choose(
    list: typeof input,
    e: Event,
    write: (name: string | null, uid: string) => void,
  ): void {
    const next = list.pick((e.currentTarget as HTMLSelectElement).value);
    write(next.name, next.uid);
  }
</script>

<Group id="device" title={t('panel.device.title')}>
  {#if shownWarnings.length > 0}
    <ul class="warnings" data-testid="panel-device-warnings">
      {#each shownWarnings as w (w.code)}
        <li class="warning" data-testid="panel-device-warning-{w.code}" data-warning={w.code}>
          <span>{w.text}</span>
          <button type="button" class="link panel-link" data-testid="panel-device-warning-fix-{w.code}" onclick={() => onFixWarnings?.(w.action.action)}>
            {w.action.label}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="row">
    <span class="label">{t('panel.device.input')}</span>
    <SelectField
      class="min-w-0 flex-1"
      size="sm"
      aria-label={t('panel.device.input')}
      data-testid="panel-device-input"
      value={input.selected}
      onchange={(e) => choose(input, e, onSetInput)}
    >
      <option value="">{t('panel.device.follow_input')}</option>
      {#each input.options as d (d.value)}
        <option value={d.value}>{d.label}</option>
      {/each}
    </SelectField>
    <span class="sr-only" data-testid="panel-device-input-name">{inputName}</span>
    {#if input.offline}<FallbackNote inUse={inUseInput} testid="panel-device-input-fallback" />{/if}
  </div>

  <div class="row">
    <span class="label">{t('panel.device.output')}</span>
    <SelectField
      class="min-w-0 flex-1"
      size="sm"
      aria-label={t('panel.device.output')}
      data-testid="panel-device-output"
      value={output.selected}
      onchange={(e) => choose(output, e, onSetOutput)}
    >
      <option value="">{t('panel.device.follow_output')}</option>
      {#each output.options as d (d.value)}
        <option value={d.value}>{d.label}</option>
      {/each}
    </SelectField>
    <span class="sr-only" data-testid="panel-device-output-name">{outputName}</span>
    {#if output.offline}<FallbackNote inUse={inUseOutput} testid="panel-device-output-fallback" />{/if}
  </div>

  {#if deviceHintVisible(runEnabled, deviceTouched)}
    <p class="hint" data-testid="panel-device-after-run">{t('panel.device.effective_after_run')}</p>
  {/if}
</Group>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-height: 28px;
  }

  .label {
    flex: none;
    min-width: 0;
    color: var(--ink-2);
    font-size: var(--fs-body);
  }

  .warnings {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .warning {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--danger-ink);
    font-size: var(--fs-small);
    line-height: 1.45;
  }

  /* 命中区与皮肤在 styles/panel.css 的 .panel-link（票 18）；这里只留本组布局差异。 */
  .link {
    align-self: flex-start;
  }

  .hint {
    margin: 0;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
</style>
