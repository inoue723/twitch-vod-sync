/**
 * Twitch VOD (twitch.tv/videos/*) に注入されるcontent script。
 * - video要素の現在位置・総尺を報告
 * - GraphQLでVODの録画開始時刻(createdAt)を取得
 * - popupからのSEEK要求で直接シークし、失敗時はリロード要求を返す
 */
import type {
  ContentRequest,
  GetStateResponse,
  SeekResponse,
  VodState,
} from '../shared/messages'

// Twitch Webクライアントの公開Client-ID(認証不要の公開メタデータ取得に使用)
const TWITCH_PUBLIC_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko'
const GQL_ENDPOINT = 'https://gql.twitch.tv/gql'

// 直接シークの検証: 目標との許容誤差(秒)と検証までの待機(ms)
const SEEK_TOLERANCE_SEC = 1.5
const SEEK_VERIFY_DELAY_MS = 450

interface VodMeta {
  createdAtMs: number | null
  title: string
  channel: string
}

let metaCache: { videoId: string; meta: VodMeta } | null = null

function getVideoId(): string | null {
  const m = location.pathname.match(/\/videos\/(\d+)/)
  return m ? m[1] : null
}

function getVideoEl(): HTMLVideoElement | null {
  return document.querySelector('video')
}

async function fetchVodMeta(videoId: string): Promise<VodMeta> {
  if (metaCache && metaCache.videoId === videoId) return metaCache.meta

  const query = `
    query VodSyncMeta($id: ID!) {
      video(id: $id) {
        createdAt
        title
        owner { displayName }
      }
    }
  `
  let meta: VodMeta = { createdAtMs: null, title: document.title, channel: '' }
  try {
    const res = await fetch(GQL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Client-ID': TWITCH_PUBLIC_CLIENT_ID,
      },
      body: JSON.stringify({ query, variables: { id: videoId } }),
    })
    const json = await res.json()
    const video = json?.data?.video
    if (video) {
      meta = {
        createdAtMs: video.createdAt ? Date.parse(video.createdAt) : null,
        title: video.title ?? document.title,
        channel: video.owner?.displayName ?? '',
      }
    }
  } catch (e) {
    console.warn('[vod-sync] fetchVodMeta failed', e)
  }
  metaCache = { videoId, meta }
  return meta
}

async function buildState(): Promise<GetStateResponse> {
  const videoId = getVideoId()
  const video = getVideoEl()
  if (!videoId) return { ok: false, error: 'VODページではありません' }
  if (!video) return { ok: false, error: 'プレイヤー読み込み中です' }

  const meta = await fetchVodMeta(videoId)
  const state: VodState = {
    // content scriptは自タブのidを知らないため暫定値。popup側で正しいtab.idに上書きされる。
    tabId: -1,
    videoId,
    title: meta.title,
    channel: meta.channel,
    createdAtMs: meta.createdAtMs,
    currentTimeSec: video.currentTime,
    durationSec: Number.isFinite(video.duration) ? video.duration : 0,
  }
  return { ok: true, state }
}

function seekTo(offsetSec: number): Promise<SeekResponse> {
  return new Promise((resolve) => {
    const video = getVideoEl()
    if (!video) {
      resolve({ ok: false, error: 'プレイヤーが見つかりません' })
      return
    }
    const target = Math.max(0, offsetSec)
    try {
      video.currentTime = target
    } catch (e) {
      resolve({ ok: false, needsReload: true, error: String(e) })
      return
    }
    // Twitchプレイヤーが独自制御でシークを巻き戻す場合があるため反映を検証
    window.setTimeout(() => {
      const cur = getVideoEl()?.currentTime ?? -1
      if (Math.abs(cur - target) <= SEEK_TOLERANCE_SEC) {
        resolve({ ok: true })
      } else {
        resolve({ ok: false, needsReload: true })
      }
    }, SEEK_VERIFY_DELAY_MS)
  })
}

chrome.runtime.onMessage.addListener(
  (msg: ContentRequest, _sender, sendResponse) => {
    if (msg.type === 'GET_STATE') {
      buildState().then(sendResponse)
      return true // 非同期応答
    }
    if (msg.type === 'SEEK') {
      seekTo(msg.targetOffsetSec).then(sendResponse)
      return true
    }
    return false
  }
)
