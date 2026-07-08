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
  permissions: ['tabs'],
  host_permissions: ['https://www.twitch.tv/*', 'https://gql.twitch.tv/*'],
  content_scripts: [
    {
      matches: ['https://www.twitch.tv/videos/*'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],
})
