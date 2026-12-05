import { useId } from 'react';
import { Icon } from './Icon';

/** A lightweight, decorative signal field, drawn entirely with SVG and CSS. */
export function SignalVisual({
  paused,
  reducedMotion,
  onToggle,
}: {
  paused: boolean;
  reducedMotion: boolean;
  onToggle: () => void;
}) {
  const id = useId().replace(/:/g, '');
  return (
    <figure
      className={`signal-stage ${paused ? 'is-paused' : ''}`}
      aria-label="Abstract signal illustration"
    >
      <div className="signal-stage-glow" />
      <div className="signal-stage-header">
        <span>SIGNAL / PERSPECTIVE</span>
        <Icon name="activity" size={17} />
      </div>
      <svg
        className="signal-sculpture"
        viewBox="0 0 600 560"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`${id}-sphere`} cx=".34" cy=".26" r=".82">
            <stop stopColor="#7598e3" stopOpacity=".20" />
            <stop offset=".45" stopColor="#24446e" stopOpacity=".12" />
            <stop offset="1" stopColor="#101a35" stopOpacity=".02" />
          </radialGradient>
          <linearGradient
            id={`${id}-glass`}
            x1="150"
            y1="110"
            x2="453"
            y2="433"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#d8e8ff" stopOpacity=".75" />
            <stop offset=".28" stopColor="#8bbaff" stopOpacity=".15" />
            <stop offset=".68" stopColor="#7c8bda" stopOpacity=".12" />
            <stop offset="1" stopColor="#bba7ed" stopOpacity=".45" />
          </linearGradient>
          <linearGradient
            id={`${id}-ribbon`}
            x1="115"
            y1="360"
            x2="474"
            y2="168"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#5678ce" stopOpacity=".1" />
            <stop offset=".25" stopColor="#819ee8" stopOpacity=".4" />
            <stop offset=".55" stopColor="#b4d8ff" />
            <stop offset=".8" stopColor="#97a5f2" />
            <stop offset="1" stopColor="#b3a1e8" stopOpacity=".2" />
          </linearGradient>
          <linearGradient
            id={`${id}-trace`}
            x1="90"
            y1="300"
            x2="506"
            y2="275"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#b0d4ff" stopOpacity="0" />
            <stop offset=".3" stopColor="#b0d4ff" stopOpacity=".6" />
            <stop offset=".7" stopColor="#b0d4ff" stopOpacity=".7" />
            <stop offset="1" stopColor="#b0d4ff" stopOpacity="0" />
          </linearGradient>
          <filter
            id={`${id}-bloom`}
            x="-60%"
            y="-60%"
            width="220%"
            height="220%"
          >
            <feGaussianBlur stdDeviation="15" />
          </filter>
        </defs>
        <g opacity=".35" stroke="#435a7e" strokeWidth=".6">
          <path d="M70 280h460M300 55v450" strokeDasharray="2 9" />
          <circle cx="300" cy="280" r="216" />
          <circle cx="300" cy="280" r="231" strokeDasharray="1 11" />
        </g>
        <ellipse
          cx="300"
          cy="448"
          rx="140"
          ry="16"
          fill="#000615"
          opacity=".45"
          filter={`url(#${id}-bloom)`}
        />
        <g className="sculpture-body">
          <circle
            cx="300"
            cy="280"
            r="171"
            fill={`url(#${id}-sphere)`}
            stroke={`url(#${id}-glass)`}
            strokeWidth="1.2"
          />
          <g stroke={`url(#${id}-glass)`} strokeWidth=".7" opacity=".55">
            <ellipse cx="300" cy="280" rx="115" ry="171" />
            <ellipse cx="300" cy="280" rx="48" ry="171" />
            <ellipse cx="300" cy="280" rx="171" ry="112" />
            <ellipse cx="300" cy="280" rx="171" ry="47" />
          </g>
          <g transform="rotate(-31 300 280)">
            <ellipse
              cx="300"
              cy="280"
              rx="207"
              ry="75"
              stroke="#86a9f5"
              strokeWidth="16"
              opacity=".17"
              filter={`url(#${id}-bloom)`}
            />
            <ellipse
              cx="300"
              cy="280"
              rx="207"
              ry="75"
              stroke={`url(#${id}-ribbon)`}
              strokeWidth="18"
              opacity=".5"
            />
            <ellipse
              cx="300"
              cy="280"
              rx="211"
              ry="70"
              stroke={`url(#${id}-ribbon)`}
              strokeWidth="1.3"
            />
            <ellipse
              cx="300"
              cy="280"
              rx="200"
              ry="80"
              stroke={`url(#${id}-glass)`}
              strokeWidth=".7"
            />
          </g>
          <path
            d="M87 300h73l19-10 20 4 20-31 24 55 19-41 16 14h23l20-14 13 9h67l14-7h88"
            stroke={`url(#${id}-trace)`}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            className="signal-highlight"
            cx="399"
            cy="218"
            r="4"
            fill="#dceaff"
          />
          <circle
            cx="399"
            cy="218"
            r="10"
            stroke="#c5daff"
            strokeOpacity=".2"
          />
        </g>
        <g stroke="#839cbd" strokeOpacity=".5">
          <path d="M76 91v14m-7-7h14M524 455v14m-7-7h14" />
        </g>
      </svg>
      <div className="signal-stage-tags">
        <span>Observe</span>
        <i />
        <span>Understand</span>
        <i />
        <span>Review</span>
      </div>
      <figcaption>
        <span>A clearer perspective</span>
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={paused || reducedMotion}
          disabled={reducedMotion}
        >
          <Icon name={paused || reducedMotion ? 'play' : 'pause'} size={12} />
          {reducedMotion
            ? 'Reduced motion'
            : paused
              ? 'Resume motion'
              : 'Pause motion'}
        </button>
      </figcaption>
    </figure>
  );
}
