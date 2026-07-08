/**
 * Twitch VOD (twitch.tv/videos/*) と live配信 (twitch.tv/{login}) に
 * 注入されるcontent script。
 * - video要素の現在位置・総尺を報告(liveは配信開始時刻+現在位置で実時刻を算出)
 * - GraphQLでVODのcreatedAt / liveの配信状態を取得
 * - popupからのSEEK要求で直接シークし、失敗時は(VODのみ)リロード要求を返す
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

// twitch.tv/{seg} の {seg} がチャンネルloginでない予約パス(live判定から除外)
const RESERVED_PATHS = new Set([
  'directory', 'videos', 'settings', 'subscriptions', 'wallet', 'friends',
  'following', 'downloads', 'store', 'turbo', 'prime', 'jobs', 'p', 'u',
  'popout', 'search', 'drops', 'bits', 'clips', 'moderator', 'dashboard',
])

interface VodMeta {
  createdAtMs: number | null
  title: string
  channel: string
}

interface LiveMeta {
  isLive: boolean
  /** 配信開始の実時刻(UTC ms)。取得失敗時は null */
  createdAtMs: number | null
  title: string
  channel: string
}

let metaCache: { videoId: string; meta: VodMeta } | null = null
let liveMetaCache: { login: string; meta: LiveMeta; at: number } | null = null

function getVideoId(): string | null {
  const m = location.pathname.match(/\/videos\/(\d+)/)
  return m ? m[1] : null
}

/** live配信ページのチャンネルlogin。twitch.tv/{login} 形式のみ対象。 */
function getChannelLogin(): string | null {
  const parts = location.pathname.split('/').filter(Boolean)
  if (parts.length !== 1) return null
  const seg = parts[0]
  if (RESERVED_PATHS.has(seg.toLowerCase())) return null
  return seg
}

function getVideoEl(): HTMLVideoElement | null {
  return document.querySelector('video')
}

/** 再生可能範囲の先端(秒)。live のライブ先端 / VOD の実質総尺。 */
function getSeekableEnd(video: HTMLVideoElement): number {
  const r = video.seekable
  if (r && r.length > 0) return r.end(r.length - 1)
  return Number.isFinite(video.duration) ? video.duration : video.currentTime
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

/** live配信の状態(配信中か・タイトル・チャンネル名)を取得する。短時間キャッシュ。 */
async function fetchLiveMeta(login: string): Promise<LiveMeta> {
  if (liveMetaCache && liveMetaCache.login === login && Date.now() - liveMetaCache.at < 5000) {
    return liveMetaCache.meta
  }
  const query = `
    query VodSyncLive($login: String!) {
      user(login: $login) {
        displayName
        stream { id createdAt }
        broadcastSettings { title }
      }
    }
  `
  let meta: LiveMeta = { isLive: false, createdAtMs: null, title: document.title, channel: login }
  try {
    const res = await fetch(GQL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Client-ID': TWITCH_PUBLIC_CLIENT_ID,
      },
      body: JSON.stringify({ query, variables: { login } }),
    })
    const json = await res.json()
    const user = json?.data?.user
    if (user) {
      meta = {
        isLive: user.stream != null,
        createdAtMs: user.stream?.createdAt ? Date.parse(user.stream.createdAt) : null,
        title: user.broadcastSettings?.title ?? document.title,
        channel: user.displayName ?? login,
      }
    }
  } catch (e) {
    console.warn('[vod-sync] fetchLiveMeta failed', e)
  }
  liveMetaCache = { login, meta, at: Date.now() }
  return meta
}

async function buildState(): Promise<GetStateResponse> {
  const videoId = getVideoId()
  if (videoId) return buildVodState(videoId)

  const login = getChannelLogin()
  if (login) return buildLiveState(login)

  return { ok: false, notApplicable: true, error: 'VOD/live配信ページではありません' }
}

async function buildVodState(videoId: string): Promise<GetStateResponse> {
  const video = getVideoEl()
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
    isLive: false,
    atLive: false,
  }
  return { ok: true, state }
}

async function buildLiveState(login: string): Promise<GetStateResponse> {
  const meta = await fetchLiveMeta(login)
  // 配信していないチャンネルページ等は同期対象外(一覧から除外)
  if (!meta.isLive) return { ok: false, notApplicable: true, error: 'オフラインです' }

  const video = getVideoEl()
  if (!video) return { ok: false, error: 'プレイヤー読み込み中です' }

  // Twitch(IVS)はライブ先端追従中、duration=Infinity・seekable.end=センチネル(2^30)を返し、
  // currentTime もセッション相対の小さい値になる。過去へシークすると duration/seekable/currentTime が
  // すべて配信開始基準の実値へ切り替わる。この duration の有限性で先端追従を判定する。
  const atLive = !Number.isFinite(video.duration)
  const currentTimeSec = video.currentTime
  // 先端追従中は seekable/duration がセンチネルで使えないため、DVR範囲は配信経過時間で近似する。
  const durationSec =
    atLive && meta.createdAtMs != null
      ? (Date.now() - meta.createdAtMs) / 1000
      : getSeekableEnd(video)

  // 過去へシーク中は video.currentTime が配信開始からの絶対経過秒になるため、
  // VODと同じく stream.createdAt + currentTime で実時刻が求まり同期できる。
  // ライブ先端追従中(atLive)は currentTime がセッション相対になり実時刻は不定だが、
  // その状態は同期対象にできず実時刻も表示しない(popup側で抑制)ため問題ない。
  const state: VodState = {
    tabId: -1,
    videoId: login,
    title: meta.title,
    channel: meta.channel,
    createdAtMs: meta.createdAtMs,
    currentTimeSec,
    durationSec,
    isLive: true,
    atLive,
  }
  return { ok: true, state }
}

const delay = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))

/** pred が真になるまで stepMs 間隔でポーリング。timeoutMs 到達で最後の評価値を返す。 */
async function waitUntil(pred: () => boolean, timeoutMs: number, stepMs: number): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true
    await delay(stepMs)
  }
  return pred()
}

/**
 * 先端追従中のliveを過去(DVR)モードへ移行させる。
 * 先端追従中は currentTime がセッション相対で絶対秒シークができないため、
 * Twitchの巻き戻しショートカット(←)を合成イベントで送り、DVRタイムラインに入れる。
 * duration が有限化すれば移行成功。合成イベントが効かない環境では false。
 */
async function enterDvrMode(video: HTMLVideoElement): Promise<boolean> {
  const send = (type: 'keydown' | 'keyup') =>
    document.dispatchEvent(
      new KeyboardEvent(type, {
        key: 'ArrowLeft',
        code: 'ArrowLeft',
        keyCode: 37,
        which: 37,
        bubbles: true,
      })
    )
  try {
    video.focus?.()
  } catch {
    /* focus不可でもキー送出は試す */
  }
  send('keydown')
  send('keyup')
  return waitUntil(() => Number.isFinite(getVideoEl()?.duration ?? Infinity), 2500, 100)
}

function seekTo(offsetSec: number): Promise<SeekResponse> {
  const video = getVideoEl()
  if (!video) return Promise.resolve({ ok: false, error: 'プレイヤーが見つかりません' })

  // liveのチャンネルURLは ?t= リロードで時刻指定できないため、リロードfallbackはしない
  const isLive = getVideoId() == null
  const target = Math.max(0, offsetSec)

  return (async (): Promise<SeekResponse> => {
    // 先端追従中は絶対秒を直接代入すると未来へ飛んで無限ロードになる。
    // まず過去モードへ移行し、duration実値化(=移行成功)を確認してから絶対秒でシークする。
    if (isLive && !Number.isFinite(video.duration)) {
      const entered = await enterDvrMode(video)
      if (!entered) return { ok: false, liveNeedsManualSeek: true }
    }

    const v = getVideoEl()
    if (!v) return { ok: false, error: 'プレイヤーが見つかりません' }
    try {
      v.currentTime = target
    } catch (e) {
      return { ok: false, needsReload: !isLive, error: String(e) }
    }
    // Twitchプレイヤーが独自制御でシークを巻き戻す場合があるため反映を検証
    await delay(SEEK_VERIFY_DELAY_MS)
    const cur = getVideoEl()?.currentTime ?? -1
    if (Math.abs(cur - target) <= SEEK_TOLERANCE_SEC) return { ok: true }
    return { ok: false, needsReload: !isLive }
  })()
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
