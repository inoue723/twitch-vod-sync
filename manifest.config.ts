import { defineManifest } from '@crxjs/vite-plugin'

export default defineManifest({
  manifest_version: 3,
  name: 'Twitch VOD Sync',
  version: '0.1.0',
  description: '複数のTwitch VODをlive配信時の実時刻で同期再生する',
  action: {
    default_popup: 'src/popup/index.html',
    default_title: 'Twitch VOD Sync',
  },
  permissions: ['tabs', 'storage'],
  host_permissions: ['https://www.twitch.tv/*', 'https://gql.twitch.tv/*'],
  content_scripts: [
    {
      // TwitchはSPA。別ページからVODへhistory遷移した場合、videos/*限定だと
      // ドキュメントが再ロードされず注入されない(=タブ再読み込みが必要になる)。
      // 全ページに注入して最初のロードで常駐させ、SPA遷移をまたいで生存させる。
      // content scriptは受動的(メッセージ受信時にlocationを都度読む)なので、
      // 非VODページに居ても副作用はない。
      matches: ['https://www.twitch.tv/*'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],
})
