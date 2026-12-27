import type { Order } from "@/domain/order";

const ROAD = 560;
/** The trip from kitchen to door. The scooter shows the stage, not a GPS position, which the text next to it says in words. */
export function Ride({ order }: { order: Order }) {
  const left = order.history.find((h) => h.status === "OUT_FOR_DELIVERY")?.at, s = order.status;
  const gone = left ? Math.max(0, (Date.now() - +new Date(left)) / 1000) : 0;
  return (
    <svg className={`ride ${s.toLowerCase()}`} viewBox="0 0 640 132" aria-hidden="true">
      <path className="road" d="M8 116H632" /><path className="dashes" d="M8 116H632" />
      <g className="kitchen">
        <path d="M14 60h70v54H14z" fill="#f1f6f3" /><path d="M8 60l8-20h66l8 20z" fill="#ffc41f" /><path d="M25 40l-3 20h14l1-20zM49 40v20h14l-1-20z" fill="#fff" />
        <path d="M22 72h26v20H22z" fill="#17683f" /><path d="M58 74h18v40H58z" fill="#b8174f" />
        <g className="steam"><path d="M28 34c-5-6 5-9 0-16" /><path d="M44 34c-5-6 5-9 0-16" /><path d="M60 34c-5-6 5-9 0-16" /></g>
      </g>
      <g className="home">
        <path d="M566 70h52v44h-52z" fill="#f1f6f3" /><path d="M558 72l34-28 34 28z" fill="#b8174f" /><path d="M584 86h17v28h-17z" fill="#17683f" /><path className="window" d="M606 82h8v9h-8z" />
        <g className="tick"><circle cx="592" cy="22" r="15" fill="#ffc41f" /><path d="M585 22l5 5 9-10" /></g>
      </g>
      <g className="trip" suppressHydrationWarning style={{ "--gone": `${-gone.toFixed(1)}s`, "--road": `${ROAD - 156}px` } as React.CSSProperties}>
        <g className="bob">
          <path d="M100 66h24v22h-24z" fill="#ffc41f" /><path d="M100 73h24" stroke="#2b1433" strokeWidth="1.500" />
          <path d="M104 104c0-12 8-15 18-15h14l5 11h10l-5-28" fill="none" stroke="#f1f6f3" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M131 88l-3-22 14 7" fill="none" stroke="#b8174f" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" /><path d="M132 88l9 3 1 8" fill="none" stroke="#2b1433" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="130" cy="55" r="8" fill="#ffc41f" /><path d="M132 55h7" stroke="#2b1433" strokeWidth="4" />
        </g>
        {[106, 152].map((x) => <g key={x} className="wheel"><circle cx={x} cy="106" r="9" fill="#2b1433" stroke="#f1f6f3" strokeWidth="2.500" /><path d={`M${x - 6} 106h12M${x} 100v12`} stroke="#f1f6f3" strokeWidth="1.500" /></g>)}
        <g className="wind"><path d="M88 74H70" /><path d="M90 86H62" /><path d="M88 98H74" /></g>
      </g>
    </svg>
  );
}
