export default function Artwork() {
  return <div className="art" aria-hidden="true">
    <svg viewBox="0 0 600 192" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 125Q60 73 106 119T230 89 M452 121C515 129 539 64 596 74" stroke="#a4dcd1" strokeWidth="1.8" strokeDasharray="4 7"/>
      <path d="M51 63h12m-6-6v12m470-24h12m-6-6v12M169 157h10m-5-5v10" stroke="#83d3c2" strokeWidth="2.8"/>
      <g transform="translate(120,40) rotate(-13)" stroke="#7ecfbc" strokeWidth="1.6">
        <path d="M0-16 15-8V9L0 17-15 9V-8Z" fill="#d5f5ea"/>
        <path d="M0 0 15-8V9L0 17Z" fill="#b4eadb"/>
        <path d="M0 0-15-8 0-16 15-8Z" fill="#edfffa"/>
      </g>
      <path d="m546 119 11 16-20 4z" stroke="#99dfd1" strokeWidth="2.5"/>
      <circle cx="199" cy="47" r="4" fill="#abded7"/>
      <circle cx="473" cy="43" r="6.5" stroke="#adcae6" strokeWidth="3"/>
      <circle cx="92" cy="147" r="4.5" fill="#fbc36e"/>
    </svg>
    <img src="/printer.webp" alt="" fetchPriority="high"/>
  </div>
}

export function Dial({index}: {index: number}) {
  const amount = [25, 48, 68, 92][index];
  const arc = "M 4 24 A 15.5 15.5 0 1 1 34 24";
  return <svg className="dial" viewBox="0 0 38 29" fill="none" aria-hidden="true">
    <g strokeWidth="3.5" strokeLinecap="round">
      <path d={arc} stroke="currentColor" opacity=".19"/>
      <path d={arc} pathLength="100" stroke="currentColor" strokeDasharray={amount + ' 100'}/>
    </g>
    <path d="M16.5 20.2 Q19 -2 21.5 20.2 A2.5 2.5 0 1 1 16.5 20.2" fill="currentColor" transform={`rotate(${amount*2.1-105} 19 20.2)`}/>
  </svg>;
}
