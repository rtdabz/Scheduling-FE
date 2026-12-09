import { useId } from "react";
import "./wicarsSchedulingAssistant.css";

const expressions = {
  working: {
    brows: "M153 105 Q161 102 169 105 M191 105 Q199 102 207 105",
    mouth: "M175 139 Q180 144 185 139",
  },
  checking: {
    brows: "M153 104 Q161 102 169 106 M191 106 Q199 102 207 104",
    mouth: "M176 140 Q180 142 184 140",
  },
  waiting: {
    brows: "M153 105 Q161 100 169 103 M191 103 Q199 100 207 105",
    mouth: "M176 141 Q180 138 184 141",
  },
  confused: {
    brows: "M151 102 Q160 97 169 104 M190 109 Q199 104 208 106",
    mouth: "M176 141 Q180 137 185 140",
  },
  frustrated: {
    brows: "M152 104 Q161 104 170 111 M190 111 Q199 104 208 104",
    mouth: "M173 144 Q180 134 187 141",
  },
};

export default function WicarsSchedulingAssistant({
  pose = "working",
}: {
  pose?: keyof typeof expressions;
}) {
  const id = useId();
  const checking = pose === "checking";
  const frustrated = pose === "frustrated";
  const confused = pose === "confused";
  const handsRaised = confused || pose === "waiting";
  const paint = (name: string) => `url(#${id}-${name})`;
  const armShape = (name: string) => `#${id}-${name}`;

  return (
    <svg
      className="wicars-assistant"
      data-pose={pose}
      viewBox={frustrated ? "108 46 144 144" : "16 43 328 226"}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}-blazer`} x2="0%" y2="100%">
          <stop stopColor="#7A1B2E" />
          <stop offset="100%" stopColor="#3D0B15" />
        </linearGradient>
        <linearGradient id={`${id}-hair`} x2="0%" y2="100%">
          <stop stopColor="#3B232B" />
          <stop offset="100%" stopColor="#180B10" />
        </linearGradient>
        <linearGradient id={`${id}-skin`} x2="0%" y2="100%">
          <stop stopColor="#FFE9DC" />
          <stop offset="100%" stopColor="#FAD0BC" />
        </linearGradient>
        <linearGradient id={`${id}-lid`} x2="100%" y2="100%">
          <stop stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#EAE3E5" />
        </linearGradient>
        <filter id={`${id}-shadow`} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#3D0B15" floodOpacity=".15" />
        </filter>
        <path
          id={`${id}-sleeve`}
          d="M146 170 C135 173 122 189 119 201 C117 206 120 211 125 211 C129 211 132 208 132 204 C133 194 142 184 151 181 Q155 176 151 172Z"
          fill="#591422"
        />
        <g id={`${id}-forearm`}>
          <path d="M119 204 Q117 216 121 229 L132 227 Q129 216 131 204 A6 6 0 0 0 119 204Z" fill="#591422" />
          <path d="M119 224 Q125 223 131 224 L132 229 L120 230 Z" fill="#FFFFFF" stroke="#D4C2C6" />
          <path
            d="M120 230 Q120 224 126 226 Q129 226 132 229 Q135 234 129 234 L124 234 Q120 234 120 230Z"
            fill={paint("skin")}
            stroke="#D9A18B"
          />
          <path d="M125 231 Q126 232 126 234 M129 230 Q130 231 130 233" fill="none" stroke="#D9A18B" strokeLinecap="round" />
        </g>
        {handsRaised && (
          <>
            <g id={`${id}-open-arm`}>
              <path
                d="M148 170 C140 169 134 177 126 188 L123 192 L106 184 L101 193 L118 205 Q125 210 132 202 L150 181 Q155 175 148 170Z"
                fill={paint("blazer")}
                stroke="#3D0B15"
              />
              <path d="M104 184 L110 186 L104 196 L99 193Z" fill="#FFFFFF" stroke="#D4C2C6" />
            </g>
            <g id={`${id}-open-hand`}>
              <path
                d="M103 188 Q100 184 96 186 L92 186 L85 184 Q81 184 83 188 L91 192 Q97 195 103 191Z"
                fill={paint("skin")}
                stroke="#D9A18B"
              />
              <path d="M92 188 Q96 187 99 190" fill="none" stroke="#D9A18B" strokeLinecap="round" />
            </g>
          </>
        )}
      </defs>

      <ellipse cx="180" cy="254" rx="132" ry="10" fill="#5A1220" opacity=".12" />
      <circle cx="116" cy="68" r="2.5" fill="#F5A623" opacity=".55" />
      <circle cx="252" cy="62" r="2" fill="#5A1220" opacity=".35" />

      {/* The back hair shares the head motion and is painted behind the blazer. */}
      <path
        className="wicars-assistant__head-motion"
        d="M134 104 C122 132 124 166 138 184 C152 192 208 192 222 184 C236 166 238 132 226 104Z"
        fill={paint("hair")}
      />

      <rect x="172" y="150" width="16" height="17" rx="6" fill={paint("skin")} />
      <path
        d="M142 174 C142 164 158 160 180 160 C202 160 218 164 218 174 L224 226 L136 226Z"
        fill={paint("blazer")}
        stroke="#3D0B15"
      />
      <path d="M167 161 L180 192 L193 161Z" fill="#FFFFFF" />
      <path
        d="M166 160 C157 162 155 172 165 175 L179 167Z M194 160 C203 162 205 172 195 175 L181 167Z"
        fill="#FFFFFF"
        stroke="#DFC9CD"
      />
      <path d="M164 163 L180 194 L173 196 L157 171Z M196 163 L180 194 L187 196 L203 171Z" fill="#460C18" />
      <path d="M180 171 L171 166 L172 176Z M180 171 L189 166 L188 176Z M178 173 L174 183 L178 181Z M182 173 L186 183 L182 181Z" fill="#F5A623" />
      <circle cx="180" cy="171" r="3.5" fill="#5A1220" stroke="#FFD166" strokeWidth="1.2" />

      <g className="wicars-assistant__head-motion">
        <g fill={paint("hair")}>
          <circle cx="132" cy="82" r="17" />
          <circle cx="228" cy="82" r="17" />
          <ellipse cx="141" cy="91" rx="8" ry="4.5" transform="rotate(-38 141 91)" fill="#F5A623" />
          <ellipse cx="219" cy="91" rx="8" ry="4.5" transform="rotate(38 219 91)" fill="#F5A623" />
        </g>
        <g fill={paint("skin")} stroke="#E3B19D">
          <circle cx="135" cy="123" r="7.5" />
          <circle cx="225" cy="123" r="7.5" />
          <path d="M136 112 C136 82 156 72 180 72 C204 72 224 82 224 112 C224 140 206 158 180 158 C154 158 136 140 136 112Z" />
        </g>
        <g fill="#FF8FA3" opacity=".45">
          <ellipse cx="151" cy="131" rx="8.5" ry="4.5" />
          <ellipse cx="209" cy="131" rx="8.5" ry="4.5" />
        </g>
        <path
          d={expressions[pose].brows}
          stroke="#26141A"
          strokeWidth={pose === "working" ? 2.2 : 3}
          strokeLinecap="round"
          fill="none"
        />
        <g className="wicars-assistant__eyes">
          <ellipse cx="161" cy="119" rx="9" ry="10.5" fill="#FFFFFF" />
          <ellipse cx="199" cy="119" rx="9" ry="10.5" fill="#FFFFFF" />
          <g className="wicars-assistant__pupils">
            <ellipse cx="161" cy="120" rx="5.5" ry="7" fill="#7A1B2E" />
            <ellipse cx="199" cy="120" rx="5.5" ry="7" fill="#7A1B2E" />
            <circle cx="161" cy="120" r="3.4" fill="#180B10" />
            <circle cx="199" cy="120" r="3.4" fill="#180B10" />
            <circle cx="159" cy="117" r="1.8" fill="#FFFFFF" />
            <circle cx="197" cy="117" r="1.8" fill="#FFFFFF" />
          </g>
          <path d="M151 116 C154 108 168 108 171 116 M189 116 C192 108 206 108 209 116" stroke="#180B10" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        </g>
        <path
          d={expressions[pose].mouth}
          stroke="#7A1B2E"
          strokeWidth={pose === "working" ? 2 : 3}
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M134 114 C133 80 155 68 180 68 C205 68 227 80 226 114 C225 132 221 146 216 152 C218 134 217 114 211 102 L204 111 L198 98 L188 112 L180 97 L171 112 L162 98 L155 111 L149 102 C143 114 142 134 144 152 C139 146 135 132 134 114Z"
          fill={paint("hair")}
        />
        <path d="M179 69 C176 56 188 50 193 58 C187 57 183 62 183 69Z" fill={paint("hair")} />
        <path d="M152 86 Q166 80 176 85 M186 85 Q198 80 210 86" stroke="#6B4451" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity=".65" />
      </g>

      {frustrated && (
        <path
          d="M228 61 L231 68 M241 65 L237 72"
          stroke="#C5751B"
          strokeWidth="3.5"
          strokeLinecap="round"
          fill="none"
        />
      )}

      {!frustrated && (
        <g>
          {confused ? (
            <g className="wicars-assistant__question">
              <circle cx="263" cy="63" r="13" fill="#FFF8EB" stroke="#F5A623" strokeWidth="1.5" />
              <path d="M259 59 C259 54 267 54 267 59 C267 62 263 62 263 65" fill="none" stroke="#8B4A15" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="263" cy="69" r="1.3" fill="#8B4A15" />
            </g>
          ) : (
            <g className="wicars-assistant__idea" opacity="0">
              <circle cx="238" cy="67" r="11" fill="#FFF8EB" stroke="#F5A623" strokeWidth="1.5" />
              <path d="M238 59 L240 65 L246 67 L240 69 L238 75 L236 69 L230 67 L236 65Z" fill="#F5A623" />
            </g>
          )}

          <rect x="46" y="242" width="268" height="9" rx="4.5" fill="#FFFFFF" stroke="#DFC9CD" strokeWidth="1.5" />
          <rect x="66" y="251" width="228" height="5" rx="2.5" fill="#5A1220" opacity=".88" />
          {/* The keyboard sits behind the lid, with a visible edge under each hand. */}
          <path d="M117 227 H243 L250 242 H110Z" fill="#D8CBD0" stroke="#BFAEB4" strokeLinejoin="round" />
          <path d="M117 235 H243 M116 238 H244" fill="none" stroke="#8C7880" strokeLinecap="round" opacity=".6" />

          {handsRaised ? (
            ["left", "right"].map((side) => (
              <g key={side} transform={side === "right" ? "translate(360 0) scale(-1 1)" : undefined}>
                <g className={`wicars-assistant__open-arm wicars-assistant__open-arm--${side}`}>
                  <use href={armShape("open-arm")} />
                  <use className="wicars-assistant__open-hand" href={armShape("open-hand")} />
                </g>
              </g>
            ))
          ) : (
            <>
              <use href={armShape("sleeve")} />
              <g className="wicars-assistant__forearm wicars-assistant__forearm--left">
                <use href={armShape("forearm")} />
              </g>
              <g transform="translate(360 0) scale(-1 1)">
                <g className="wicars-assistant__shoulder--right">
                  <use href={armShape("sleeve")} />
                  <g className="wicars-assistant__forearm wicars-assistant__forearm--right">
                    <use href={armShape("forearm")} />
                  </g>
                </g>
              </g>
            </>
          )}

          <g filter={paint("shadow")}>
            <rect x="135" y="191" width="90" height="46" rx="6" fill={paint("lid")} stroke="#CFC0C5" strokeWidth="1.5" />
            <rect x="139" y="195" width="82" height="38" rx="4" fill="#FAF6F7" />
            <circle cx="180" cy="214" r="8.5" fill="#5A1220" />
            <path d="M176 211.5 L178 217.5 L180 213.5 L182 217.5 L184 211.5" stroke="#F5A623" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </g>

          <g className="wicars-assistant__calendar" filter={paint("shadow")}>
            <rect x="34" y="92" width="69" height="66" rx="9" fill="#FFFFFF" stroke="#E3CFD3" strokeWidth="1.5" />
            <path d="M34 101 Q34 92 43 92 H94 Q103 92 103 101 V109 H34Z" fill="#5A1220" />
            <path d="M49 88 V97 M88 88 V97" fill="none" stroke="#F5A623" strokeWidth="4" strokeLinecap="round" />
            {[115, 128, 141].map((y) =>
              [42, 56, 70, 84].map((x) => (
                <rect key={`${x}-${y}`} x={x} y={y} width="10" height="8" rx="2" fill="#F3E8EA" />
              )),
            )}
            <rect className="wicars-assistant__day" x="56" y="128" width="10" height="8" rx="2" fill="#F5A623" />
            {checking && (
              <rect className="wicars-assistant__scan" x="40" y="113" width="56" height="12" rx="3" fill="#FFD166" fillOpacity=".38" stroke="#D9961C" strokeWidth="1.5" />
            )}
          </g>

          {[88, 119, 150].map((y, index) => (
            <g key={y} transform={`translate(251 ${y})`}>
              <g
                className={`wicars-assistant__card wicars-assistant__card--${index + 1}`}
                filter={paint("shadow")}
              >
                <rect width="72" height="25" rx="6" fill="#FFFFFF" stroke="#E3CFD3" strokeWidth="1.3" />
                <rect width="6" height="25" rx="3" fill={index === 1 ? "#F5A623" : "#5A1220"} />
                <rect x="13" y="7" width={index === 1 ? 27 : 36} height="3.5" rx="1.75" fill="#5A1220" opacity=".75" />
                <rect x="13" y="15" width={index === 1 ? 41 : 29} height="3.5" rx="1.75" fill="#F5A623" />
                {checking ? (
                  <path className="wicars-assistant__plot-check" d="M57 12.5 L61 16.5 L68 8.5" fill="none" stroke="#34724D" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <circle cx="62" cy="12.5" r="3.5" fill="#F5A623" opacity=".35" />
                )}
              </g>
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}
