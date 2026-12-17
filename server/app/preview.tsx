import { useEffect, useRef, useState } from "react";
import { Box, ClipboardList, Maximize, Minimize, Mouse, RotateCcw } from "lucide-react";
import { mountBunny } from "./bunny";
import { colors } from "./catalog";

type Viewer = { reset():void; setColor(hex:string):void; dispose():void };

function Sample({hex}: {hex:string}) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer|null>(null);
  const current = useRef(hex);
  const [error, setError] = useState(false);
  useEffect(() => {
    current.current = hex;
    viewer.current?.setColor(hex);
  }, [hex]);
  useEffect(() => {
    let live = true;
    mountBunny(host.current!, current.current).then((result: Viewer) => {
      if (!live) { result.dispose(); return; }
      viewer.current = result;
      result.setColor(current.current);
    }).catch(() => { if (live) setError(true); });
    return () => { live = false; viewer.current?.dispose(); viewer.current = null; };
  }, []);
  return <div className="stage">
    <div className="grid-floor"/>
    <div className="model" ref={host}/>
    <span className="badge">示例模型</span>
    {error ? <div className="no-3d"><i style={{background:hex}}/>暂时无法显示 3D 样品</div> :
      <div className="preview-controls">
        <span className="hint"><Mouse size={15}/><span className="desktop-only">拖动旋转 · 滚轮缩放</span><span className="mobile-only">单指旋转 · 双指缩放</span></span>
        <button type="button" className="icon-button" title="重置视角" aria-label="重置视角" onClick={()=>viewer.current?.reset()}><RotateCcw size={16}/></button>
      </div>}
  </div>;
}
export function Preview({name, color, speed}: {name:string;color:keyof typeof colors;speed:number}) {
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  return <aside className="panel sidebar">
    <div className="section-head">
      <h2><Box/>颜色预览</h2>
      <button type="button" title="放大预览" aria-label="放大预览" className="icon-button" onClick={() => { setExpanded(true); dialog.current?.showModal(); }}><Maximize/></button>
    </div>
    <Sample hex={colors[color]}/>
    <section className="summary">
      <h2><ClipboardList/>申请概览</h2>
      <dl>
        <div><dt>打印名称</dt><dd className={!name ? "unset":""}>{name || "待填写"}</dd></div>
        <div><dt>打印颜色</dt><dd><i className="dot" style={{background:colors[color]}}/>{color}</dd></div>
        <div><dt>打印速度</dt><dd>{speed}%</dd></div>
      </dl>
    </section>
    <dialog ref={dialog} className="pop big" onClose={() => setExpanded(false)} aria-label="颜色预览">
      <div className="section-head"><h2><Box/>颜色预览 · {color}</h2>
        <button type="button" aria-label="退出放大" className="icon-button" onClick={() => dialog.current?.close()}><Minimize/></button>
      </div>
      {expanded && <Sample hex={colors[color]}/>}
    </dialog>
  </aside>;
}
