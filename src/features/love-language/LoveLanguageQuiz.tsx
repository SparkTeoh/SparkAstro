import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Download, RotateCcw, Share2, X } from "lucide-react";
import { LANGS, LANG_LEARN, LANG_META, MODES, PART_META, type Lang, type Mode, type Part } from "./data";
import { profile, shapeOf, type Answer, type Profile } from "./scoring";
import { Bars, ICONS, Poster, Ring, posterToPng } from "./ResultChart";
import "./love-language.css";

const STORAGE_KEY = "sp-love-language-v1";
const PAGE_PATH = "/love-language";
/** 选完之后停一下再跳下一题，让人看得到自己选了什么 */
const ADVANCE_MS = 260;
const NAV_OFFSET = 84;

interface Session {
  mode: Mode;
  step: number;
  answers: Answer[];
  done: boolean;
}

type Step =
  | { kind: "intro"; part: Part; partIndex: number; partCount: number; size: number }
  | { kind: "q"; index: number };

/** 详细版在每个部分开头插一页说明；快速版只有一个部分，直接开始。 */
function buildSteps(mode: Mode): Step[] {
  const list = MODES[mode].questions;
  const parts = [...new Set(list.map((x) => x.part))];
  const steps: Step[] = [];
  list.forEach((item, index) => {
    if (parts.length > 1 && (index === 0 || list[index - 1].part !== item.part)) {
      steps.push({
        kind: "intro",
        part: item.part,
        partIndex: parts.indexOf(item.part),
        partCount: parts.length,
        size: list.filter((x) => x.part === item.part).length,
      });
    }
    steps.push({ kind: "q", index });
  });
  return steps;
}

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== "object") return false;
  const s = value as Session;
  if (s.mode !== "quick" && s.mode !== "deep") return false;
  const total = MODES[s.mode].questions.length;
  return (
    Array.isArray(s.answers) &&
    s.answers.length === total &&
    s.answers.every((a) => a === 0 || a === 1 || a === null) &&
    Number.isInteger(s.step) &&
    s.step >= 0 &&
    s.step < buildSteps(s.mode).length &&
    typeof s.done === "boolean" &&
    (!s.done || s.answers.every((a) => a !== null))
  );
}

export default function LoveLanguageQuiz() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 刷新页面不丢进度：存在 sessionStorage，关掉分页就清掉
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (isSession(saved)) setSession(saved);
    } catch {
      // 读不到就从头开始
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // 无痕模式可能写不进去，不影响作答
    }
  }, [ready, session]);

  // 换画面时，如果内容开头不在视线里，就卷回去
  const view = session ? (session.done ? "result" : `quiz-${session.step}`) : "landing";
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    const el = rootRef.current;
    if (!el) return;
    // 84 = 顶部固定导航的高度再留一点空隙；内容开头被导航盖住也算「不在视线里」
    const top = el.getBoundingClientRect().top;
    if (top < NAV_OFFSET || top > window.innerHeight * 0.4) window.scrollTo({ top: window.scrollY + top - NAV_OFFSET });
  }, [view]);

  const start = useCallback((mode: Mode) => {
    setSession({ mode, step: 0, answers: MODES[mode].questions.map(() => null), done: false });
  }, []);

  return (
    <div ref={rootRef} className="ll-root">
      {!session && <Landing onStart={start} />}
      {session && !session.done && <Quiz session={session} setSession={setSession} />}
      {session?.done && <Result session={session} onRestart={() => setSession(null)} onStart={start} />}
    </div>
  );
}

/* ---------- 首页：选版本 ---------- */

function Landing({ onStart }: { onStart: (mode: Mode) => void }) {
  return (
    <>
      <section className="sp-wrap sp-hero sp-hero--single">
        <div className="sp-stack">
          <p className="sp-eyebrow">爱的语言测试</p>
          <h1 className="sp-h1">
            <span className="ll-nobreak">你最需要哪一种</span>
            <span className="ll-nobreak">
              <em>爱的语言</em>？
            </span>
          </h1>
          <p className="sp-lede">
            有人要听到，有人要看到行动，有人只要一个拥抱。每个人感受爱的方式不一样，用错方式，就会变成你很努力，对方却没感觉。花几分钟，找出你的那一种。
          </p>
        </div>
      </section>

      <section className="sp-wrap sp-section sp-section--alt sp-section--tight" aria-label="选择版本">
        <div className="sp-grid sp-grid--2">
          <article className="sp-card sp-card--pad-lg ll-mode">
            <span className="sp-meta">
              {MODES.quick.questions.length} 题 · {MODES.quick.minutes}
            </span>
            <h2 className="sp-h3 ll-mode__title">快速版</h2>
            <p className="sp-body">{MODES.quick.forWho}。二选一，跟着感觉点下去，马上知道你的主要爱的语言。</p>
            <ul className="sp-check">
              <li>每题只有两个选择，点了自动跳下一题</li>
              <li>结果：五种语言的排名和占比</li>
              <li>附上「爱你的人可以怎么做」</li>
            </ul>
            <button type="button" className="sp-button sp-button--primary ll-mode__cta" onClick={() => onStart("quick")}>
              开始快速版 <ArrowRight size={18} aria-hidden="true" />
            </button>
          </article>

          <article className="sp-card sp-card--pad-lg ll-mode">
            <span className="sp-meta">
              {MODES.deep.questions.length} 题 · {MODES.deep.minutes}
            </span>
            <h2 className="sp-h3 ll-mode__title">详细版</h2>
            <p className="sp-body">{MODES.deep.forWho}。从三个角度看同一件事：什么让你感觉被爱、什么最伤你、你自己怎么对人好。</p>
            <ul className="sp-check">
              <li>完整报告：主要语言、次要语言、盲点</li>
              <li>你的情绪地雷在哪里</li>
              <li>你「想收到的」和「习惯给的」是不是同一种</li>
            </ul>
            <button type="button" className="sp-button sp-button--ink ll-mode__cta" onClick={() => onStart("deep")}>
              开始详细版 <ArrowRight size={18} aria-hidden="true" />
            </button>
          </article>
        </div>
        <p className="ll-lead">
          作答时，想着你的另一半。单身的话，想着你最亲近、最在乎的那个人。
          <a className="sp-text-link" href="#ll-learn">
            想先了解五种爱的语言？往下看 ↓
          </a>
        </p>
      </section>

      {/* ---------- 教学区：认识五种爱的语言 ---------- */}
      <section className="sp-wrap sp-section" id="ll-learn" aria-labelledby="ll-why">
        <div className="ll-why">
          <div className="sp-stack">
            <p className="sp-eyebrow">认识爱的语言</p>
            <h2 className="sp-h2" id="ll-why">
              为什么你很用心，对方却<em>感觉不到</em>
            </h2>
          </div>
          <div className="ll-why__body">
            <p className="sp-copy">
              「爱的语言」是婚姻辅导专家 Gary Chapman 提出来的讲法。他辅导夫妻几十年，发现同一件事一直重复：两个人都很努力在爱对方，却都觉得自己没有被爱。问题通常不是爱得不够，而是表达的方式对方接收不到。
            </p>
            <p className="sp-copy">
              他把人表达爱、感受爱的方式归成五种。每个人都有一种最听得懂的，叫「主要语言」。对方用这种方式爱你，你很快就感觉到；用别的方式，就算做了很多，你也可能没什么感觉。
            </p>
            <p className="sp-copy">
              最常见的情况是：我们会用自己想被爱的方式去爱人。喜欢收礼物的人一直送礼物，看重行动的人静静做很多事。如果对方的语言刚好不一样，这些心意就一直送不到。
            </p>
            <p className="ll-pull">爱不是看你给了多少，是看对方收到多少。</p>
          </div>
        </div>
      </section>

      <section className="sp-wrap sp-section sp-section--alt" aria-labelledby="ll-five">
        <div className="sp-stack">
          <p className="sp-eyebrow">五种语言</p>
          <h2 className="sp-h2" id="ll-five">
            爱有<em>五种说法</em>
          </h2>
          <p className="sp-copy">
            两个人的语言不一样，就像一个讲华语、一个讲马来文，都很用心，却互相听不懂。先认识这五种，点任何一种可以直接看详细解释。
          </p>
        </div>
        <ul className="ll-langs">
          {LANGS.map((k) => {
            const meta = LANG_META[k];
            const Icon = ICONS[k];
            return (
              <li key={k} className="sp-card sp-card--pad sp-card--link ll-lang">
                <span className="ll-chip" style={{ background: meta.color, color: meta.onColor }}>
                  <Icon size={26} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <h3 className="sp-h3">
                  <a className="sp-card__stretch" href={`#ll-lang-${k}`}>
                    {meta.name}
                  </a>
                </h3>
                <p className="sp-body">{meta.oneLine}</p>
              </li>
            );
          })}
        </ul>

        {LANGS.map((k, i) => {
          const meta = LANG_META[k];
          const learn = LANG_LEARN[k];
          const Icon = ICONS[k];
          return (
            <article key={k} className="sp-card sp-card--pad-lg ll-teach" id={`ll-lang-${k}`} aria-labelledby={`ll-lang-${k}-title`}>
              <div className="ll-detail__head">
                <span className="ll-chip ll-chip--lg" style={{ background: meta.color, color: meta.onColor }}>
                  <Icon size={34} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <div className="sp-stack ll-tight">
                  <span className="sp-meta">
                    0{i + 1} / 0{LANGS.length}
                  </span>
                  <h3 className="sp-h2 ll-detail__title" id={`ll-lang-${k}-title`}>
                    {meta.name}
                  </h3>
                  <p className="ll-tagline">{meta.tagline}</p>
                </div>
              </div>
              <p className="sp-copy ll-wide">{learn.core}</p>
              <div className="ll-cols ll-cols--3">
                <div className="sp-stack ll-tight">
                  <h4 className="sp-h3">日常的样子</h4>
                  <ul className="sp-check">
                    {learn.looks.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
                <div className="sp-stack ll-tight">
                  <h4 className="sp-h3">最容易伤到这种人</h4>
                  <ul className="sp-check">
                    {meta.hurts.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
                <div className="sp-stack ll-tight">
                  <h4 className="sp-h3">怎么讲这种语言</h4>
                  <ul className="sp-check">
                    {learn.speak.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              </div>
              <p className="ll-myth">{learn.myth}</p>
            </article>
          );
        })}
      </section>

      <section className="sp-wrap sp-section" aria-labelledby="ll-points">
        <div className="sp-stack">
          <p className="sp-eyebrow">记住这四点</p>
          <h2 className="sp-h2" id="ll-points">
            用得上的<em>四个重点</em>
          </h2>
        </div>
        <div className="sp-grid sp-grid--2">
          {[
            ["每个人都有主要语言和次要语言", "五种你都需要，只是其中一两种最快让你感觉被爱。"],
            ["我们习惯用自己的语言去爱人", "所以「我对你那么好，你怎么没感觉」这句话才会那么常听到。"],
            ["对方的语言是可以学的", "它不是天生的性格，是一种选择和练习。一开始会不自然，就像学一种新语言，讲多了就顺。"],
            ["不只用在另一半身上", "孩子、父母、朋友、同事和团队，每个人感觉被重视的方式都不一样。带团队的人尤其用得上。"],
          ].map(([title, body], i) => (
            <article key={title} className="sp-card sp-card--pad">
              <span className="sp-meta">0{i + 1}</span>
              <h3 className="sp-h3">{title}</h3>
              <p className="sp-body">{body}</p>
            </article>
          ))}
        </div>

        <article className="sp-card sp-card--pad-lg sp-card--heavy" aria-labelledby="ll-clues">
          <p className="sp-eyebrow">怎么找出自己的语言</p>
          <h2 className="sp-h2 ll-detail__title" id="ll-clues">
            三个线索，帮你<em>找出来</em>
          </h2>
          <ol className="ll-steps">
            <li>
              <strong>你最常要求什么、埋怨什么？</strong>
              如果你常讲「你都没有时间陪我」，答案多半是精心的时刻。
            </li>
            <li>
              <strong>什么最伤你？</strong>
              同一件事，有人无所谓，有人会难受很久。最痛的地方，通常就是最在乎的地方。
            </li>
            <li>
              <strong>你自己怎么对人好？</strong>
              你最自然的付出方式，常常就是你想收到的方式。
            </li>
          </ol>
          <p className="sp-body">详细版测试就是照这三个角度来问的。</p>
          <div className="sp-actions">
            <button type="button" className="sp-button sp-button--primary" onClick={() => onStart("quick")}>
              开始快速版 <ArrowRight size={18} aria-hidden="true" />
            </button>
            <button type="button" className="sp-button sp-button--ink" onClick={() => onStart("deep")}>
              开始详细版 <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </article>

        <p className="ll-note">
          一个提醒：爱的语言是很好用的沟通工具，但不是科学定律。研究对「每个人只有一种主要语言」的支持并不一致，人也会随人生阶段改变。把结果当成和对方聊天的起点，不要拿来给人贴标签。
        </p>
        <p className="ll-note">
          五种语言的概念来自 Gary Chapman 博士的书《爱的五种语言》。这一页的题目和解释是 Spark Liang 团队自己写的，不是官方测验，和原作者、出版社都没有关系。结果只是让你更了解自己、方便和对方沟通，不是心理诊断。
        </p>
      </section>
    </>
  );
}

/* ---------- 作答 ---------- */

function Quiz({ session, setSession }: { session: Session; setSession: React.Dispatch<React.SetStateAction<Session | null>> }) {
  const { mode, step, answers } = session;
  const steps = useMemo(() => buildSteps(mode), [mode]);
  const list = MODES[mode].questions;
  const current = steps[step];
  const answered = answers.filter((a) => a !== null).length;
  const timer = useRef<number | null>(null);
  const [locked, setLocked] = useState(false);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const go = useCallback(
    (delta: number) => {
      setSession((s) => {
        if (!s || s.done) return s;
        const next = s.step + delta;
        if (next < 0) return s;
        if (next >= steps.length) return s.answers.every((a) => a !== null) ? { ...s, done: true } : s;
        return { ...s, step: next };
      });
    },
    [setSession, steps.length],
  );

  const choose = useCallback(
    (value: 0 | 1) => {
      if (locked || current.kind !== "q") return;
      const index = current.index;
      setLocked(true);
      setSession((s) => (s ? { ...s, answers: s.answers.map((a, i) => (i === index ? value : a)) } : s));
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setLocked(false);
        go(1);
      }, ADVANCE_MS);
    },
    [current, go, locked, setSession],
  );

  const quit = () => {
    if (answered > 0 && !window.confirm("现在退出，这次选的答案不会保留。确定要退出吗？")) return;
    setSession(null);
  };

  // 键盘：1 / A 选上面，2 / B 选下面，Backspace 回上一题
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (current.kind === "q" && (key === "1" || key === "a")) choose(0);
      else if (current.kind === "q" && (key === "2" || key === "b")) choose(1);
      else if (key === "backspace" && !locked) go(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choose, current, go, locked]);

  const part = current.kind === "q" ? list[current.index].part : current.part;
  const partNames = [...new Set(list.map((x) => x.part))];
  const eyebrow =
    partNames.length > 1
      ? `${MODES[mode].label} · 第 ${partNames.indexOf(part) + 1} 部分 ${PART_META[part].label}`
      : MODES[mode].label;

  return (
    <section className="sp-wrap ll-quiz" aria-label={`${MODES[mode].label}答题`}>
      <div className="ll-quiz__top">
        <p className={`sp-eyebrow${part === "hurt" ? " sp-eyebrow--danger" : ""}`}>{eyebrow}</p>
        <span className="ll-quiz__count" aria-hidden="true">
          {current.kind === "q" ? current.index + 1 : answered} / {list.length}
        </span>
      </div>
      <div
        className="ll-progress"
        role="progressbar"
        aria-label="答题进度"
        aria-valuemin={0}
        aria-valuemax={list.length}
        aria-valuenow={answered}
        aria-valuetext={`已答 ${answered} 题，共 ${list.length} 题`}
      >
        <span style={{ width: `${(answered / list.length) * 100}%` }} />
      </div>

      {current.kind === "intro" ? (
        <div className="sp-card sp-card--pad-lg sp-card--heavy ll-inter" key={`intro-${step}`}>
          <span className="sp-meta">
            第 {current.partIndex + 1} 部分 / 共 {current.partCount} 部分 · {current.size} 题
          </span>
          <h1 className="sp-h2 ll-inter__title">{PART_META[current.part].title}</h1>
          <p className="sp-copy">{PART_META[current.part].intro}</p>
          <div className="sp-actions">
            <button type="button" className="sp-button sp-button--primary" onClick={() => go(1)} autoFocus>
              {current.partIndex === 0 ? "开始" : "继续"} <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="ll-question" aria-live="polite">
          <h1 className="sp-h2 ll-quiz__prompt">{PART_META[part].prompt}</h1>
          <div className="ll-options">
            {([0, 1] as const).map((value) => {
              const item = list[current.index];
              const picked = answers[current.index] === value;
              return (
                <button
                  key={value}
                  type="button"
                  className={`ll-option${picked ? " is-picked" : ""}`}
                  aria-pressed={picked}
                  onClick={() => choose(value)}
                >
                  <span className="ll-option__key" aria-hidden="true">
                    {picked ? <Check size={18} strokeWidth={3} /> : value === 0 ? "A" : "B"}
                  </span>
                  <span className="ll-option__text" key={`${current.index}-${value}`}>
                    {value === 0 ? item.ta : item.tb}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="ll-quiz__foot">
        <button type="button" className="ll-link" onClick={() => go(-1)} disabled={step === 0 || locked}>
          <ArrowLeft size={16} aria-hidden="true" /> 上一步
        </button>
        <span className="ll-quiz__hint">用电脑可以直接按 1 / 2 来选</span>
        <button type="button" className="ll-link" onClick={quit}>
          退出
        </button>
      </div>
    </section>
  );
}

/* ---------- 结果 ---------- */

const name = (k: Lang) => LANG_META[k].name;

/** 一句话结论，页面和结果图共用。 */
function verdict(p: Profile): { short: string; long: string; shape: string } {
  const [a, b] = p.order;
  const level = p.order.filter((k) => p.scores[k] === p.scores[a]);
  if (level.length >= 3) {
    return {
      short: "均衡型：没有单一主语言",
      long: `你有 ${level.length} 种语言同分：${level.map((k) => `「${name(k)}」`).join("、")}。你感受爱的方式很全面，没有哪一种特别高，下面先用排最前面的那一种来解读。`,
      shape: "均衡型",
    };
  }
  if (p.scores[a] === p.scores[b]) {
    return {
      short: `${name(a)} × ${name(b)}`,
      long: `你有两种同分的主要语言：「${name(a)}」和「${name(b)}」。两种对你一样重要，少了哪一种你都会觉得不够。`,
      shape: "双语型",
    };
  }
  const shape = shapeOf(p);
  if (shape === "clear") {
    return {
      short: `主要语言：${name(a)}`,
      long: `你的主要爱的语言是「${name(a)}」，而且很明显，接下来是「${name(b)}」。`,
      shape: "主语言很明显",
    };
  }
  if (shape === "dual") {
    return {
      short: `主要语言：${name(a)}`,
      long: `你的主要爱的语言是「${name(a)}」，「${name(b)}」也很接近。这两种对你都重要。`,
      shape: "双语型",
    };
  }
  return {
    short: `主要语言：${name(a)}`,
    long: `你的主要爱的语言是「${name(a)}」，不过几种语言的分数都很接近。你感受爱的方式比较全面，不会只认一种。`,
    shape: "均衡型",
  };
}

function shareText(p: Profile, url: string): string {
  const lines = p.order.map((k, i) => `${i + 1}. ${name(k)} ${p.percent[k]}%`);
  return `我的爱的语言测试结果：\n${lines.join("\n")}\n你也来做一次，看我们合不合：${url}`;
}

function Result({ session, onRestart, onStart }: { session: Session; onRestart: () => void; onStart: (mode: Mode) => void }) {
  const { mode, answers } = session;
  const list = MODES[mode].questions;
  const deep = mode === "deep";

  // 详细版：「被爱」和「受伤」两部分合起来才是你想收到的爱
  const recv = useMemo(() => profile(list, answers, deep ? ["love", "hurt"] : undefined), [list, answers, deep]);
  const hurt = useMemo(() => (deep ? profile(list, answers, ["hurt"]) : null), [list, answers, deep]);
  const give = useMemo(() => (deep ? profile(list, answers, ["give"]) : null), [list, answers, deep]);
  const love = useMemo(() => (deep ? profile(list, answers, ["love"]) : null), [list, answers, deep]);

  const [active, setActive] = useState<Lang | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [shot, setShot] = useState<{ url: string; file: File } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [origin, setOrigin] = useState("https://sparkliang.com");
  const posterRef = useRef<SVGSVGElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(
    () => () => {
      if (shot) URL.revokeObjectURL(shot.url);
    },
    [shot],
  );

  const pageUrl = `${origin}${PAGE_PATH}`;
  const v = verdict(recv);
  const [first, second] = recv.order;
  const last = recv.order[recv.order.length - 1];
  const tied = recv.scores[first] === recv.scores[second];
  const text = shareText(recv, pageUrl);

  const copy = async (what: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      window.setTimeout(() => setCopied((c) => (c === what ? null : c)), 1800);
    } catch {
      window.prompt("复制这段文字：", value);
    }
  };

  const save = async () => {
    if (!posterRef.current || busy) return;
    setBusy(true);
    setSaveError(false);
    try {
      const blob = await posterToPng(posterRef.current, "/Logo.svg");
      const file = new File([blob], "我的爱的语言.png", { type: "image/png" });
      setShot({ url: URL.createObjectURL(blob), file });
      dialogRef.current?.showModal();
    } catch {
      setSaveError(true);
    } finally {
      setBusy(false);
    }
  };

  const canShareFile = !!shot && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [shot.file] });
  const shareFile = async () => {
    if (!shot) return;
    try {
      await navigator.share({ files: [shot.file], title: "我的爱的语言" });
    } catch {
      // 用户取消分享，不用处理
    }
  };

  const primary = LANG_META[first];
  const PrimaryIcon = ICONS[first];
  const secondary = LANG_META[second];
  const SecondaryIcon = ICONS[second];

  return (
    <>
      <section className="sp-wrap ll-result" aria-labelledby="ll-result-title">
        <article className="sp-card sp-card--heavy ll-report">
          <header className="ll-report__head">
            <img className="ll-report__logo" src="/Logo.svg" alt="Spark Liang" width={1413} height={649} />
            <p className="sp-eyebrow">
              {MODES[mode].label} · 测试结果 · {v.shape}
            </p>
            <h1 className="sp-h2 ll-report__title" id="ll-result-title" ref={headingRef} tabIndex={-1}>
              我的<em>爱的语言</em>
            </h1>
          </header>
          <div className="ll-report__chart">
            <Ring profile={recv} active={active} onActive={setActive} animated />
            <Bars profile={recv} active={active} onActive={setActive} label="五种爱的语言的占比，由高到低" />
          </div>
          <p className="ll-report__verdict">{v.long}</p>
          <p className="ll-report__foot">
            百分比 = 你选这种语言的次数 ÷ 总题数。横条用 40% 当满格，因为每种语言只在 40% 的题目里出现，满格就是它每次出现你都选它。
          </p>
        </article>

        <div className="sp-actions ll-result__actions">
          <button type="button" className="sp-button sp-button--primary" onClick={save} disabled={busy}>
            <Download size={18} aria-hidden="true" /> {busy ? "制作中…" : "下载结果图"}
          </button>
          <a
            className="sp-button sp-button--ghost"
            href={`https://wa.me/?text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Share2 size={18} aria-hidden="true" /> WhatsApp 分享
          </a>
          <button type="button" className="sp-button sp-button--ghost" onClick={() => copy("result", text)}>
            {copied === "result" ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            {copied === "result" ? "已复制" : "复制结果"}
          </button>
          <button type="button" className="sp-button sp-button--ghost" onClick={onRestart}>
            <RotateCcw size={18} aria-hidden="true" /> 重新做一次
          </button>
        </div>
        {saveError && (
          <p className="ll-note" role="alert">
            这个浏览器做不出图片。你可以直接 screenshot 上面的结果，或者用「复制结果」。
          </p>
        )}
      </section>

      <section className="sp-wrap sp-section sp-section--alt" aria-label="结果解读">
        <article className="sp-card sp-card--pad-lg ll-detail">
          <div className="ll-detail__head">
            <span className="ll-chip ll-chip--lg" style={{ background: primary.color, color: primary.onColor }}>
              <PrimaryIcon size={34} strokeWidth={1.7} aria-hidden="true" />
            </span>
            <div className="sp-stack ll-tight">
              <span className="sp-meta">
                {tied ? "同分的主要语言" : "主要语言"} · {recv.percent[first]}%
              </span>
              <h2 className="sp-h2 ll-detail__title">{primary.name}</h2>
              <p className="ll-tagline">{primary.tagline}</p>
            </div>
          </div>
          <p className="sp-copy ll-wide">{primary.summary}</p>
          <div className={`ll-cols${deep ? " ll-cols--3" : ""}`}>
            {deep && (
              <>
                <div className="sp-stack ll-tight">
                  <h3 className="sp-h3">你会特别在意</h3>
                  <ul className="sp-check">
                    {primary.signs.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
                <div className="sp-stack ll-tight">
                  <h3 className="sp-h3">最容易伤到你</h3>
                  <ul className="sp-check">
                    {primary.hurts.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              </>
            )}
            <div className="sp-stack ll-tight">
              <h3 className="sp-h3">爱你的人可以这样做</h3>
              <ul className="sp-check">
                {primary.forPartner.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="ll-quote">
            <span className="sp-meta">可以直接传给对方的一句话</span>
            <p>「{primary.ask}」</p>
            <button type="button" className="ll-link" onClick={() => copy("ask", primary.ask)}>
              {copied === "ask" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied === "ask" ? "已复制" : "复制这句话"}
            </button>
          </div>
        </article>

        <div className="sp-grid sp-grid--2">
          <article className="sp-card sp-card--pad-lg">
            <div className="ll-detail__head">
              <span className="ll-chip" style={{ background: secondary.color, color: secondary.onColor }}>
                <SecondaryIcon size={26} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <div className="sp-stack ll-tight">
                <span className="sp-meta">
                  {tied ? "同分的主要语言" : "次要语言"} · {recv.percent[second]}%
                </span>
                <h2 className="sp-h3">{secondary.name}</h2>
              </div>
            </div>
            <p className="sp-body">{secondary.summary}</p>
            {deep && (
              <ul className="sp-check">
                {secondary.forPartner.slice(0, 3).map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            )}
          </article>
          <article className="sp-card sp-card--pad-lg">
            <div className="ll-detail__head">
              <span className="ll-chip" style={{ background: LANG_META[last].color, color: LANG_META[last].onColor }}>
                {(() => {
                  const LastIcon = ICONS[last];
                  return <LastIcon size={26} strokeWidth={1.8} aria-hidden="true" />;
                })()}
              </span>
              <div className="sp-stack ll-tight">
                <span className="sp-meta">你的盲点 · {recv.percent[last]}%</span>
                <h2 className="sp-h3">{LANG_META[last].name}</h2>
              </div>
            </div>
            <p className="sp-body">{LANG_META[last].asLowest}</p>
            <p className="sp-body">
              分数低不代表你不需要，只是它排比较后面。真正要留意的是：这可能刚好是对方的主要语言。
            </p>
          </article>
        </div>

        {deep && give && hurt && love && <DeepInsights recv={recv} give={give} hurt={hurt} love={love} />}

        {deep ? (
          <article className="sp-card sp-card--pad-lg">
            <span className="sp-meta">下一步</span>
            <h2 className="sp-h3">知道了，然后呢？</h2>
            <ol className="ll-steps">
              <li>
                <strong>把结果传给对方。</strong>
                不用解释太多，把上面那句话和结果图一起传过去就够了。
              </li>
              <li>
                <strong>叫对方也做一次。</strong>
                你的语言只是一半，另一半是对方的。两份结果放在一起看，才知道平时哪里对不上。
              </li>
              <li>
                <strong>这个星期只试一件事。</strong>
                从「爱你的人可以这样做」里面选一样，请对方试试看；你也从对方的清单里选一样来做。一个星期后再聊，看感觉有没有不一样。
              </li>
            </ol>
          </article>
        ) : (
          <article className="sp-cta ll-upsell">
            <div className="sp-stack">
              <p className="sp-eyebrow">想看得更仔细？</p>
              <h2 className="sp-h2 ll-upsell__title">快速版告诉你「是什么」，详细版告诉你「为什么」。</h2>
              <p className="sp-copy">
                {MODES.deep.questions.length} 题、{MODES.deep.minutes}。多看两件事：什么最容易伤到你，还有你「想收到的」和「习惯给的」是不是同一种语言。
              </p>
            </div>
            <div>
              <button type="button" className="sp-button sp-button--ink" onClick={() => onStart("deep")}>
                做详细版 <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          </article>
        )}
      </section>

      {/* 保存图片用的海报：不显示在页面上，只拿来转成 PNG */}
      <div className="ll-offscreen" aria-hidden="true">
        <Poster ref={posterRef} profile={recv} modeLabel={MODES[mode].label} headline={v.short} url={pageUrl.replace(/^https?:\/\//, "")} />
      </div>

      <dialog ref={dialogRef} className="ll-dialog" aria-label="结果图">
        {shot && <img src={shot.url} alt={`我的爱的语言测试结果：${recv.order.map((k) => `${name(k)} ${recv.percent[k]}%`).join("，")}`} />}
        <p className="sp-body">用手机可以长按图片来储存，再分享到 Instagram 或 WhatsApp。</p>
        <div className="sp-actions">
          {shot && (
            <a className="sp-button sp-button--primary" href={shot.url} download="我的爱的语言.png">
              <Download size={18} aria-hidden="true" /> 下载图片
            </a>
          )}
          {canShareFile && (
            <button type="button" className="sp-button sp-button--ghost" onClick={shareFile}>
              <Share2 size={18} aria-hidden="true" /> 分享
            </button>
          )}
          <button type="button" className="sp-button sp-button--ghost" onClick={() => dialogRef.current?.close()}>
            <X size={18} aria-hidden="true" /> 关闭
          </button>
        </div>
      </dialog>
    </>
  );
}

/* ---------- 详细版才有的三个视角 ---------- */

function DeepInsights({ recv, give, hurt, love }: { recv: Profile; give: Profile; hurt: Profile; love: Profile }) {
  const recvTop = recv.order[0];
  const giveTop = give.order[0];
  const hurtTop = hurt.order[0];
  const loveTop = love.order[0];

  const gap =
    giveTop === recvTop
      ? `你给爱和收爱用的是同一种语言：「${name(recvTop)}」。好处是你很清楚自己要什么；要留意的是，你很容易以为对方也一样。先搞清楚对方的语言，再决定怎么付出。`
      : `你最希望收到的是「${name(recvTop)}」，但你最常给出去的是「${name(giveTop)}」。也就是说，你对人好的方式，不一定是你自己最需要的。两件事可以做：第一，直接告诉对方你要的是「${name(recvTop)}」，不要等对方猜；第二，问清楚「${name(giveTop)}」是不是对方真的需要的，不然很容易变成你很努力，对方却没感觉。`;

  const mine =
    hurtTop === loveTop
      ? `最容易伤到你的，和最能打动你的，是同一种语言。这说明「${name(hurtTop)}」真的是你最需要的，结果很一致。`
      : `你的地雷区在「${name(hurtTop)}」，和最能打动你的「${name(loveTop)}」不是同一种。这表示「${name(hurtTop)}」是你的底线：对方做到了，你不一定特别感动；做不到，你会很难受。`;

  return (
    <>
      <article className="sp-card sp-card--pad-lg">
        <span className="sp-meta">收到 vs 付出</span>
        <h2 className="sp-h3">你想收到的，和你习惯给的</h2>
        <div className="ll-compare">
          <div className="sp-stack ll-tight">
            <h3 className="ll-compare__title">你想收到的</h3>
            <Bars profile={recv} compact label="你想收到的爱，由高到低" />
          </div>
          <div className="sp-stack ll-tight">
            <h3 className="ll-compare__title">你习惯给的</h3>
            <Bars profile={give} compact label="你习惯付出的方式，由高到低" />
          </div>
        </div>
        <p className="sp-copy ll-wide">{gap}</p>
        {giveTop !== recvTop && <p className="sp-body ll-wide">{LANG_META[giveTop].asGiver}</p>}
      </article>

      <article className="sp-card sp-card--pad-lg sp-card--danger">
        <span className="sp-meta">情绪地雷</span>
        <h2 className="sp-h3">你的地雷区：{name(hurtTop)}</h2>
        <p className="sp-copy ll-wide">{LANG_META[hurtTop].hurtNote}</p>
        <ul className="sp-check">
          {LANG_META[hurtTop].hurts.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="sp-body ll-wide">{mine}</p>
      </article>

      <article className="sp-card sp-card--pad-lg">
        <span className="sp-meta">三个角度</span>
        <h2 className="sp-h3">同一个你，三种问法</h2>
        <dl className="ll-lenses">
          {(
            [
              ["被爱的时候，最打动你的", loveTop],
              ["最容易伤到你的那一块", hurtTop],
              ["对人好的时候，最常用的", giveTop],
            ] as const
          ).map(([label, k]) => {
            const Icon = ICONS[k];
            return (
              <div key={label} className="ll-lens">
                <dt>{label}</dt>
                <dd>
                  <span className="ll-chip ll-chip--sm" style={{ background: LANG_META[k].color, color: LANG_META[k].onColor }}>
                    <Icon size={18} strokeWidth={2} aria-hidden="true" />
                  </span>
                  {name(k)}
                </dd>
              </div>
            );
          })}
        </dl>
      </article>
    </>
  );
}
