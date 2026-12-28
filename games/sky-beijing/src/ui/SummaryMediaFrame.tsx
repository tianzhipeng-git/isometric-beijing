import { useState } from 'react';
import { Copy, Film, Image as ImageIcon, Share2 } from 'lucide-react';
import type { SkywritingPostcardAspect, SkywritingVideoArtifact } from '../types';
import {
  canNativeSharePostcard,
  copyPostcardToClipboard,
  sharePostcardImage,
} from '../game/postcardPortrait';
import '../styles/skywriting.css';

export interface SummaryMediaFrameProps {
  isSkywriting: boolean;
  hasPainting: boolean;
  title?: string;
  imageDataUrl: string | null;
  portraitImageDataUrl?: string | null;
  video?: SkywritingVideoArtifact | null;
  postcardAspect: SkywritingPostcardAspect;
  onChangeAspect: (aspect: SkywritingPostcardAspect) => void;
}

export function SummaryMediaFrame({
  isSkywriting,
  hasPainting,
  title,
  imageDataUrl,
  portraitImageDataUrl,
  video,
  postcardAspect,
  onChangeAspect,
}: SummaryMediaFrameProps) {
  const [mediaTab, setMediaTab] = useState<'postcard' | 'video'>('postcard');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const activePostcardUrl =
    isSkywriting && postcardAspect === 'portrait' && portraitImageDataUrl
      ? portraitImageDataUrl
      : imageDataUrl;

  return (
    <div className="postcard-frame">
      <div className="sw-media-head">
        {isSkywriting ? (
          <div className="sw-tabs" role="tablist" aria-label="成片媒体切换">
            <button
              type="button"
              role="tab"
              aria-selected={mediaTab === 'postcard'}
              className={`sw-tab ${mediaTab === 'postcard' ? 'sw-tab--active' : ''}`}
              onClick={() => setMediaTab('postcard')}
            >
              <ImageIcon size={12} /> 航迹明信片
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mediaTab === 'video'}
              className={`sw-tab ${mediaTab === 'video' ? 'sw-tab--active' : ''}`}
              onClick={() => setMediaTab('video')}
            >
              <Film size={12} /> 绘制过程视频
            </button>
          </div>
        ) : (
          <span style={{ fontWeight: 800, fontSize: 12, color: 'var(--gold-bright)' }}>
            {hasPainting ? '云端航迹画卷 · 天际彩绘珍藏' : '云端飞翼 · 专属航迹明信片'}
          </span>
        )}

        {isSkywriting && mediaTab === 'postcard' ? (
          <div className="sw-tabs" role="group" aria-label="明信片比例">
            <button
              type="button"
              className={`sw-tab ${postcardAspect === 'landscape' ? 'sw-tab--active' : ''}`}
              onClick={() => onChangeAspect('landscape')}
            >
              横版 16:9
            </button>
            <button
              type="button"
              className={`sw-tab ${postcardAspect === 'portrait' ? 'sw-tab--active' : ''}`}
              onClick={() => onChangeAspect('portrait')}
            >
              竖版 9:16
            </button>
          </div>
        ) : (
          <span className="mono-num" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            {isSkywriting && mediaTab === 'video'
              ? video
                ? `${video.durationSec.toFixed(1)}s · ${video.extension.toUpperCase()}`
                : '未录制'
              : '1200 × 675 PNG'}
          </span>
        )}
      </div>

      {isSkywriting && mediaTab === 'video' ? (
        video ? (
          <video src={video.blobUrl} controls loop playsInline className="sw-video-player" />
        ) : (
          <div className="postcard-placeholder">
            本次未开启自动录屏或当前浏览器不支持画布录制
          </div>
        )
      ) : activePostcardUrl ? (
        <img
          src={activePostcardUrl}
          alt="云端飞翼像素飞行轨迹明信片"
          className={`postcard-image ${isSkywriting && postcardAspect === 'portrait' ? 'sw-postcard-portrait' : ''}`}
        />
      ) : (
        <div className="postcard-placeholder">正在绘制定制航迹明信片…</div>
      )}

      {isSkywriting && mediaTab === 'postcard' && activePostcardUrl ? (
        <div className="sw-share-row">
          <button
            type="button"
            className="sw-chip"
            onClick={() => {
              void copyPostcardToClipboard(activePostcardUrl).then((ok) => {
                setCopyStatus(ok ? 'copied' : 'failed');
                setTimeout(() => setCopyStatus('idle'), 2000);
              });
            }}
          >
            <Copy size={12} />
            {copyStatus === 'copied' ? '已复制图片' : copyStatus === 'failed' ? '复制受限' : '复制图片'}
          </button>
          {canNativeSharePostcard() ? (
            <button
              type="button"
              className="sw-chip"
              onClick={() => {
                void sharePostcardImage(activePostcardUrl, title || '云端飞翼 · 天际彩绘');
              }}
            >
              <Share2 size={12} /> 系统分享
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
