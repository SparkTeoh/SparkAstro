import { forwardRef } from "react";
import { ConciergeBell, Gift, HandHeart, Hourglass, MessageCircleHeart, type LucideIcon } from "lucide-react";
import { LANG_META, type Lang } from "./data";
import type { Profile } from "./scoring";

export const ICONS: Record<Lang, LucideIcon> = {
  W: MessageCircleHeart,
  T: Hourglass,
  G: Gift,
  S: ConciergeBell,
  P: HandHeart,
};

/**
 * 每种语言在一份测验里最多拿到 40%（每题只有两种语言对决，一种语言只出现在 2/5 的题目里），
 * 所以横条以 40% 为满格：满格 = 每次出现都选它。
 */
const BAR_MAX = 40;
export const barFill = (pct: number) => Math.min(100, (pct / BAR_MAX) * 100);

/** 这种语言出现过几次：每题出现两种语言，五种语言平均分 */
const appearances = (p: Profile) => (p.total * 2) / 5;
export const countLabel = (p: Profile, k: Lang) => `出现 ${appearances(p)} 次，选了 ${p.scores[k]} 次`;

/* ---------- 圆环 ---------- */

const C = 150;
const R = 130;
const STROKE = 16;
const DISC = 98;
const CAP_DEG = ((STROKE / 2 / R) * 180) / Math.PI; // 圆头超出线段端点的角度
const GAP_DEG = 5; // 相邻两段之间看得见的空隙

const point = (deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return [C + R * Math.sin(rad), C - R * Math.cos(rad)].map((n) => n.toFixed(2)).join(" ");
};

interface Segment {
  k: Lang;
  d: string;
}

/** 从 12 点钟方向开始、按排名顺时针排。0% 的语言不画。 */
function segments(p: Profile): Segment[] {
  const shown = p.order.filter((k) => p.percent[k] > 0);
  if (shown.length <= 1) return [];
  const reserved = 2 * CAP_DEG + GAP_DEG;
  const usable = 360 - shown.length * reserved;
  let cursor = reserved / 2;
  return shown.map((k) => {
    const sweep = (p.percent[k] / 100) * usable;
    const d = `M ${point(cursor)} A ${R} ${R} 0 ${sweep > 180 ? 1 : 0} 1 ${point(cursor + sweep)}`;
    cursor += sweep + reserved;
    return { k, d };
  });
}

interface RingProps {
  profile: Profile;
  /** 正在指着哪一种语言（和横条联动） */
  active?: Lang | null;
  onActive?: (k: Lang | null) => void;
  /** 进场动画只在页面上用；导出图片时关掉 */
  animated?: boolean;
}

/** 只有图形、不带 <svg> 外壳，方便放进页面和海报两个地方。 */
export function RingMarks({ profile, active = null, onActive, animated = false }: RingProps) {
  const top = profile.order[0];
  const meta = LANG_META[top];
  const Icon = ICONS[top];
  const segs = segments(profile);
  const iconSize = 92;
  return (
    <g>
      {segs.length === 0 ? (
        <circle cx={C} cy={C} r={R} fill="none" stroke={meta.color} strokeWidth={STROKE} />
      ) : (
        segs.map(({ k, d }, i) => (
          <path
            key={k}
            d={d}
            fill="none"
            stroke={LANG_META[k].color}
            strokeWidth={STROKE}
            strokeLinecap="round"
            pathLength={1}
            className={animated ? "ll-ring__seg" : undefined}
            style={animated ? { animationDelay: `${120 + i * 110}ms` } : undefined}
            opacity={active && active !== k ? 0.25 : 1}
            onMouseEnter={onActive ? () => onActive(k) : undefined}
            onMouseLeave={onActive ? () => onActive(null) : undefined}
          >
            <title>{`${LANG_META[k].name} ${profile.percent[k]}%（${countLabel(profile, k)}）`}</title>
          </path>
        ))
      )}
      <circle cx={C} cy={C} r={DISC} fill={meta.color} className={animated ? "ll-ring__disc" : undefined} />
      <Icon
        x={C - iconSize / 2}
        y={C - iconSize / 2}
        size={iconSize}
        color={meta.onColor}
        strokeWidth={1.6}
        className={animated ? "ll-ring__icon" : undefined}
      />
    </g>
  );
}

export function Ring(props: RingProps) {
  const { profile } = props;
  const label = profile.order.map((k) => `${LANG_META[k].name} ${profile.percent[k]}%`).join("，");
  return (
    <svg className="ll-ring" viewBox="0 0 300 300" role="img" aria-label={`圆环图：${label}`}>
      <RingMarks {...props} />
    </svg>
  );
}

/* ---------- 横条 ---------- */

interface BarsProps {
  profile: Profile;
  active?: Lang | null;
  onActive?: (k: Lang | null) => void;
  compact?: boolean;
  label: string;
}

export function Bars({ profile, active = null, onActive, compact = false, label }: BarsProps) {
  return (
    <ol className={`ll-bars${compact ? " ll-bars--compact" : ""}`} aria-label={label}>
      {profile.order.map((k, i) => {
        const meta = LANG_META[k];
        return (
          <li
            key={k}
            className={`ll-bar${active && active !== k ? " is-dim" : ""}`}
            style={{ "--c": meta.color, "--v": `${barFill(profile.percent[k])}%`, "--i": i } as React.CSSProperties}
            title={countLabel(profile, k)}
            onMouseEnter={onActive ? () => onActive(k) : undefined}
            onMouseLeave={onActive ? () => onActive(null) : undefined}
          >
            <span className="ll-bar__name">
              <i className="ll-dot" aria-hidden="true" />
              {meta.name}
            </span>
            <strong className="ll-bar__pct">{profile.percent[k]}%</strong>
            <span className="ll-bar__track" aria-hidden="true">
              <span className="ll-bar__fill" />
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- 海报（保存成图片用） ---------- */

export const POSTER_W = 1080;
export const POSTER_H = 1350;
/** logo 由 canvas 另外画上去（SVG 转图片时读不到外部文件），这里只留位置 */
export const POSTER_LOGO = { x: 130, y: 108, h: 62 };

const INK = "#003054";
const SOFT = "#4a6072";
// 转成图片时用不到网页字体，只能靠系统字体
const FONT = "'PingFang SC','Hiragino Sans GB','Noto Sans SC','Noto Sans CJK SC','Microsoft YaHei',sans-serif";

interface PosterProps {
  profile: Profile;
  modeLabel: string;
  headline: string;
  url: string;
}

export const Poster = forwardRef<SVGSVGElement, PosterProps>(function Poster({ profile, modeLabel, headline, url }, ref) {
  const left = 130;
  const right = 950;
  const ringSize = 390;
  const titleSize = 88;
  // 中文字是等宽的：标题居中时，「爱的语言」四个字的起点可以直接算出来
  const title = "我的爱的语言";
  const titleLeft = POSTER_W / 2 - (title.length * titleSize) / 2;
  return (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={POSTER_W} height={POSTER_H} viewBox={`0 0 ${POSTER_W} ${POSTER_H}`}>
      <rect width={POSTER_W} height={POSTER_H} fill="#f1efe9" />
      <rect x={74} y={74} width={960} height={1230} rx={36} fill={INK} />
      <rect x={60} y={60} width={960} height={1230} rx={36} fill="#ffffff" stroke={INK} strokeWidth={4} />

      <text x={right} y={150} textAnchor="end" fontFamily={FONT} fontSize={28} fontWeight={700} fill={SOFT}>
        {`爱的语言测试 · ${modeLabel}`}
      </text>

      <rect x={titleLeft + 2 * titleSize - 6} y={262} width={4 * titleSize + 12} height={30} fill="#f8961d" opacity={0.32} />
      <text x={POSTER_W / 2} y={282} textAnchor="middle" fontFamily={FONT} fontSize={titleSize} fontWeight={900} fill={INK}>
        {title}
      </text>
      <text x={POSTER_W / 2} y={346} textAnchor="middle" fontFamily={FONT} fontSize={36} fontWeight={700} fill={SOFT}>
        {headline}
      </text>

      <g transform={`translate(${POSTER_W / 2 - ringSize / 2} 386) scale(${ringSize / 300})`}>
        <RingMarks profile={profile} />
      </g>

      {profile.order.map((k, i) => {
        const y = 862 + i * 70;
        const meta = LANG_META[k];
        const width = ((right - left) * barFill(profile.percent[k])) / 100;
        return (
          <g key={k}>
            <circle cx={left + 12} cy={y - 12} r={12} fill={meta.color} />
            <text x={left + 38} y={y} fontFamily={FONT} fontSize={34} fontWeight={700} fill={INK}>
              {meta.name}
            </text>
            <text x={right} y={y} textAnchor="end" fontFamily={FONT} fontSize={36} fontWeight={900} fill={INK}>
              {`${profile.percent[k]}%`}
            </text>
            <rect x={left} y={y + 14} width={right - left} height={16} rx={5} fill={meta.color} opacity={0.14} />
            {width > 0 && <rect x={left} y={y + 14} width={Math.max(width, 10)} height={16} rx={5} fill={meta.color} />}
          </g>
        );
      })}

      <text x={POSTER_W / 2} y={1248} textAnchor="middle" fontFamily={FONT} fontSize={28} fontWeight={700} fill={SOFT}>
        {`你也来做一次 → ${url}`}
      </text>
    </svg>
  );
});

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`图片载入失败：${src.slice(0, 40)}`));
    img.src = src;
  });
}

/** 把海报 SVG 画到 canvas 上，补上 logo，输出 PNG。 */
export async function posterToPng(svg: SVGSVGElement, logoSrc: string): Promise<Blob> {
  const xml = new XMLSerializer().serializeToString(svg);
  const poster = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
  const canvas = document.createElement("canvas");
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持 canvas");
  ctx.drawImage(poster, 0, 0, POSTER_W, POSTER_H);
  try {
    const logo = await loadImage(logoSrc);
    const ratio = logo.naturalWidth / logo.naturalHeight || 1413 / 649;
    ctx.drawImage(logo, POSTER_LOGO.x, POSTER_LOGO.y, POSTER_LOGO.h * ratio, POSTER_LOGO.h);
  } catch {
    // logo 画不上去不影响结果图
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("图片输出失败"))), "image/png");
  });
}
