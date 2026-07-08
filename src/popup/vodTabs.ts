/**
 * popup側のChrome API操作: VODタブ列挙・状態取得・シーク/リロード実行。
 */
import {
  formatT,
  type GetStateResponse,
  type SeekResponse,
  type VodState,
} from '../shared/messages'

const VOD_URL_MATCH = 'https://www.twitch.tv/videos/*'

/** 現在の状態取得や同期結果を表す行データ */
export interface VodRow {
  tabId: number
  /** タブのURL(リロードfallback用のベース) */
  url: string
  state: VodState | null
  /** state取得に失敗した場合の理由 */
  error?: string
}

/**
 * content scriptにメッセージを送る。未注入(拡張導入前から開いていたタブ等)なら null。
 * content scriptはmanifestで宣言済みのため、ページ読み込み時に自動注入される。
 */
async function sendMessage<T>(tabId: number, message: unknown): Promise<T | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T
  } catch {
    return null
  }
}

/** 開いている全Twitch VODタブの状態を収集する */
export async function collectVodRows(): Promise<VodRow[]> {
  const tabs = await chrome.tabs.query({ url: [VOD_URL_MATCH] })
  const rows = await Promise.all(
    tabs.map(async (tab): Promise<VodRow | null> => {
      if (tab.id == null) return null
      const res = await sendMessage<GetStateResponse>(tab.id, { type: 'GET_STATE' })
      if (!res) {
        return { tabId: tab.id, url: tab.url ?? '', state: null, error: '応答なし(ページ再読み込みが必要かもしれません)' }
      }
      if (!res.ok || !res.state) {
        return { tabId: tab.id, url: tab.url ?? '', state: null, error: res.error ?? '状態取得に失敗' }
      }
      // content scriptは自タブのidを知らない(sender.tabがundefined)ため、
      // ここで確実なtab.idを状態に上書きする。
      return { tabId: tab.id, url: tab.url ?? '', state: { ...res.state, tabId: tab.id } }
    })
  )
  return rows.filter((r): r is VodRow => r !== null)
}

/** URLから ?t などの既存クエリ/ハッシュを除いたベースURLを返す */
function baseVodUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.origin}${u.pathname}`
  } catch {
    return url.split('?')[0]
  }
}

/**
 * 指定タブを目標オフセットへシークする。
 * 直接シークが検証失敗(needsReload)なら ?t= 付きURLへタブをリロードする。
 * @returns 実際に使った手段
 */
export async function applySeek(
  tabId: number,
  url: string,
  targetOffsetSec: number
): Promise<'direct' | 'reload' | 'failed'> {
  const res = await sendMessage<SeekResponse>(tabId, {
    type: 'SEEK',
    targetOffsetSec,
  })
  if (res && res.ok) return 'direct'

  if (!res || res.needsReload) {
    // popup主導でリロード(content応答が途切れる問題を回避)
    const target = `${baseVodUrl(url)}?t=${formatT(targetOffsetSec)}`
    try {
      await chrome.tabs.update(tabId, { url: target })
      return 'reload'
    } catch {
      return 'failed'
    }
  }
  return 'failed'
}
