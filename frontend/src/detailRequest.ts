import { t } from './i18n'

export async function detailRequest(url: string, body?: unknown) {
  const response = await fetch(url, body === undefined ? { cache: 'no-store' } : { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) })
  const value = await response.json()
  if (!response.ok || !value.ok) throw new Error(value.error || t('errors.actionFailed'))
  return value
}
