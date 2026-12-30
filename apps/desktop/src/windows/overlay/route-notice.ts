import { t, tf } from '$lib/i18n';
import { providerName } from '$lib/settings/ai/logic';

/** 翻译服务切换后的一行提示：本地与系统翻译用人话名，其余用服务商显示名。 */
export function routeNotice(backend: string): string {
  const name =
    backend === 'local' ? t('overlay.route_local') : backend === 'system_mt' ? t('overlay.route_system') : providerName(backend);
  return tf('overlay.route_switched', { name });
}
