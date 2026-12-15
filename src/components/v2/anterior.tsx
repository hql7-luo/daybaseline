import type { Muscle } from "../../lib/model"

// Front view drawn at the same scale as the back view. The tones encode roles, never load.
export function Anterior({groups, primary}: { groups: Muscle[]; primary: ReadonlySet<Muscle> }) {
  const tone = (part?: Muscle) => !part || !groups.includes(part) ? "rest"
    : primary.has(part) ? "main" : "support"
  const palette = {
    rest: "var(--anatomy)",
    main: "var(--teal)",
    support: "color-mix(in srgb, var(--teal) 52%, var(--anatomy))",
  }
  const fill = (part?: Muscle) => palette[tone(part)]
  return <svg aria-hidden="true" className="bodyMap anterior" viewBox="0 0 200 360"
    fill={fill()} stroke="var(--card)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">

    {/* Neutral head */}
    <path d="M100 3C88 3 83 10 84 23Q80 20 83 30Q84 34 87 34C89 46 95 52 100 53C105 52 111 46 113 34Q116 34 117 30Q120 20 116 23C117 10 112 3 100 3Z"/>
    {[false,true].map(right=><g key={String(right)} transform={right?"translate(200 0) scale(-1 1)":undefined}>
      {/* Neck and collarbone */}
      <path d="M89 40L87 54L100 61L100 52Q93 50 89 40Z"/>
      <path d="M87 53Q76 56 70 58L100 62L100 60Z"/>

      {/* Front deltoid, chest, biceps and forearm */}
      <path fill={fill("shoulders")} d="M73 58C56 52 43 63 42 86Q52 85 58 79Q61 66 73 58Z"/>
      <path fill={fill("chest")} d="M74 59Q88 61 100 62L100 97Q84 103 71 97Q61 91 59 80Q62 66 74 59Z"/>
      <g fill={fill("arms")}>
        <path d="M43 85C37 95 41 108 35 119L43 125Q54 115 57 96L59 81Q52 85 43 85Z"/>
        <path d="M36 116C25 128 30 144 20 166L30 169C37 152 46 142 45 120Q39 124 36 116Z"/>
      </g>
      <path d="M20 165C18 171 12 176 12 182L11 193Q12 196 14 193L16 185L15 197Q15 201 18 198L21 187L20 198Q22 201 23 197L27 183Q28 182 28 187Q31 191 32 186L31 175L30 168Z"/>

      {/* Obliques and abdominals */}
      <g fill={fill("core")}>
        <path d="M61 84Q67 97 84 102L84 147Q74 142 70 129C71 115 66 103 61 84Z"/>
        <rect x="86.5" y="102" width="12.5" height="13" rx="3.5"/>
        <rect x="86.5" y="117" width="12.5" height="13" rx="3.5"/>
        <rect x="86.5" y="132" width="12.5" height="13" rx="3.5"/>
        <path d="M86.5 147L99 147L99 170Q91 166 86.5 152Z"/>
      </g>
      <path d="M69 131Q73 143 85 150L99 172L99 178L86 174Q72 162 67 147Z"/>

      {/* Quadriceps, knee and lower leg */}
      <g fill={fill("legs")}>
        <path d="M67 149C57 163 57 190 62 214Q66 231 72 245L80 240Q78 214 82 192Q84 178 86 173Q73 164 67 149Z"/>
        <path d="M86 174Q82 192 80 214Q80 233 85 247L93 245Q98 223 98 197L99 180Z"/>
        <path d="M72 261C64 278 64 292 69 306L75 325L80 323Q78 296 82 268Z"/>
        <path d="M82 264Q90 266 90 282C90 296 85 310 80 322Q78 292 82 264Z"/>
      </g>
      <path d="M72 247Q80 242 92 247Q94 256 88 262Q78 264 73 258Z"/>
      <path d="M74 323L84 323L86 336Q89 344 86 352C82 356 74 356 70 352Q64 350 60 349Q57 346 62 342C72 336 74 332 74 323Z"/>
    </g>)}
  </svg>
}
