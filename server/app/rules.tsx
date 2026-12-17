"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { BookOpen, Check, ChevronRight, List, Search, X } from "lucide-react";
import { chapters } from "./rules-data";
import "./rules.css";

type RulesProps = {
  onClose: () => void;
  onAgree: () => void;
  accepted: boolean;
};

const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
const groups = chapters.map(({ title, items }, section) => ({
  title,
  rules: items.map(([name, text], index) => {
    const num = section * 10 + index + 1;
    return { name, text, num, search: normalize(`第${num}条 ${title} ${name} ${text}`) };
  }),
}));
const total = groups.reduce((sum, group) => sum + group.rules.length, 0);

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function getRule() {
  return Number(location.hash.match(/^#rule-(\d+)$/)?.[1]) || 0;
}

function reveal(num: number) {
  const rule = document.getElementById(`rule-${num}`);
  rule?.focus({ preventScroll: true });
  rule?.scrollIntoView({ block: "start", behavior: "instant" });
}

export default function Rules({ onClose, onAgree, accepted }: RulesProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const directory = useRef<HTMLDivElement>(null);
  const previous = useRef(0);
  const searchBox = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState(accepted);
  const active = useSyncExternalStore(subscribe, getRule, () => 0);
  const query = normalize(search);
  const matches = groups.map(({ title, rules }) => ({
    title,
    rules: rules.filter((rule) => rule.search.includes(query)),
  })).filter(({ rules }) => rules.length);
  const count = matches.reduce((sum, group) => sum + group.rules.length, 0);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    const link = directory.current?.querySelector<HTMLAnchorElement>(
      `a[href="#rule-${active || previous.current}"]`
    );
    if (active) {
      previous.current = active;
      reveal(active);
    } else if (previous.current) {
      (link ?? directory.current)?.focus({ preventScroll: true });
    }
    link?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [active]);

  function updateSearch(value: string) {
    setSearch(value);
    if (directory.current) directory.current.scrollTop = 0;
  }

  return (
    <dialog className="rules-modal" ref={dialog} aria-labelledby="rules-heading"
      data-view={active ? "rule" : "directory"}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="rules-header">
        <BookOpen size={23} aria-hidden />
        <h2 id="rules-heading">3D 打印规则须知</h2>
        <span>共 {total} 条</span>
        <button type="button" aria-label="关闭规则" onClick={onClose}><X size={22} /></button>
      </div>
      <div className="rules-content">
        <nav className="rules-nav" aria-label="规则目录">
          <div className="rules-search">
            <Search size={18} aria-hidden />
            <input ref={searchBox} type="text" inputMode="search" enterKeyHint="search"
              aria-label="搜索规则" placeholder="搜索规则名称或内容" value={search}
              onChange={(event) => updateSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                directory.current?.querySelector("a")?.click();
              }} />
            {search && <button type="button" aria-label="清空搜索" onClick={() => {
              updateSearch("");
              searchBox.current?.focus();
            }}><X size={17} /></button>}
          </div>
          <div className="rules-nav-summary" role="status">
            {query ? `找到 ${count} 条规则` : "规则目录"}
          </div>
          <div className="rules-index" ref={directory} tabIndex={-1}>
            {matches.map(({ title, rules }) => <div key={title}>
              <h3>{title}</h3>
              {rules.map(({ name, num }) => <a href={`#rule-${num}`} key={num}
                aria-current={active === num ? "location" : undefined}
                onClick={() => { if (active === num) reveal(num); }}>
                <span>{String(num).padStart(2, "0")}</span>
                {name}
                <ChevronRight size={15} aria-hidden />
              </a>)}
            </div>)}
            {!count && <p>没有匹配的规则，试试其他关键词。</p>}
          </div>
        </nav>

        <div className="rules-reader">
          <div className="rules-bar">
            <a href="#rules" onClick={() => {
              if (!active) {
                directory.current?.scrollTo(0, 0);
                searchBox.current?.focus();
              }
            }}>
              <List size={17} aria-hidden /> 回到目录
            </a>
            <span>规则正文</span>
          </div>
          <div className="rules-text" tabIndex={0} aria-label="规则正文" role="region">
            {groups.map(({ title, rules }) => <section key={title}>
              <h3>{title}</h3>
              {rules.map(({ name, text, num }) =>
                <article key={num} id={`rule-${num}`} tabIndex={-1}
                  aria-labelledby={`rule-title-${num}`} data-active={active === num}>
                  <h4 id={`rule-title-${num}`}><span>第 {num} 条</span>{name}</h4>
                  <p>{text}</p>
                </article>
              )}
            </section>)}
          </div>
        </div>
      </div>
      <div className="rules-footer">
        <label>
          <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
          我已阅读并同意以上规则
        </label>
        <button type="button" className="rules-agree" disabled={!checked}
          onClick={() => { if (checked) onAgree(); }}>
          <Check size={18} aria-hidden />同意并返回
        </button>
      </div>
    </dialog>
  );
}
