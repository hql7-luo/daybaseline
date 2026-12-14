import { useId } from "react"
import type { Muscle } from "../../lib/model"

// Original vector drawing for the overview. The tones encode roles, never load.
export function Posterior({groups, primary}: { groups: Muscle[]; primary: ReadonlySet<Muscle> }) {
  const id = useId()
  const tone = (part?: Muscle) => !part || !groups.includes(part) ? "rest"
    : primary.has(part) ? "main" : "support"
  const fill = (part?: Muscle) => "url(#" + id + "-" + tone(part) + ")"
  const palette = {
    rest: "var(--anatomy)",
    main: "var(--teal)",
    support: "color-mix(in srgb, var(--teal) 52%, var(--anatomy))",
  }
  return <svg aria-hidden="true" className="bodyMap posterior" viewBox="0 0 200 360"
    fill={fill()} stroke="var(--card)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      {Object.entries(palette).map(([name, color]) =>
        <linearGradient id={id+"-"+name} key={name} x1="0" y1="0" x2=".9" y2="1">
          <stop stopColor={"color-mix(in srgb,"+color+" 82%,white)"}/>
          <stop offset=".48" stopColor={color}/>
          <stop offset="1" stopColor={"color-mix(in srgb,"+color+" 83%,#203c55)"}/>
        </linearGradient>)}
    </defs>

    {/* Neutral head, ears and nape */}
    <path d="M89 32L88 49Q100 65 112 49L111 32Z"/>
    <path d="M100 3C88 3 83 10 84 23Q80 20 83 30Q84 34 87 34C89 44 94 41 100 44C106 41 111 44 113 34Q116 34 117 30Q120 20 116 23C117 10 112 3 100 3Z"/>
    {[false,true].map(right=><g key={String(right)} transform={right?"translate(200 0) scale(-1 1)":undefined}>
      {/* Posterior deltoid, triceps and forearm */}
      <path fill={fill("shoulders")} d="M76 59C56 52 43 63 42 86Q53 85 60 79Q63 67 76 59Z"/>
      <g fill={fill("arms")}>
        <path d="M43 85C37 95 41 108 35 119L43 125Q54 115 57 96L59 80Q52 85 43 85Z"/>
        <path d="M57 84Q46 93 46 112Q57 104 57 84Z" fill="#132e41" fillOpacity=".12" stroke="none"/>
        <path d="M36 116C25 128 30 144 20 166L30 169C37 152 46 142 45 120Q39 124 36 116Z"/>
        <path d="M34 123Q29 146 25 164Q37 140 34 123Z" fill="#132e41" fillOpacity=".11" stroke="none"/>
      </g>
      <path d="M20 165C18 171 12 176 12 182L11 193Q12 196 14 193L16 185L15 197Q15 201 18 198L21 187L20 198Q22 201 23 197L27 183Q28 182 28 187Q31 191 32 186L31 175L30 168Z"/>

      {/* Trapezius, shoulder blade, latissimus and lumbar fascia */}
      <g fill={fill("back")} data-role={tone("back")} data-muscle="back">
        <path d="M89 39C86 51 73 52 61 58C74 60 84 66 89 80Q93 91 100 101L100 53Z"/>
        <path d="M60 80Q63 65 73 62L87 74Q77 85 60 80Z"/>
        <path d="M59 80Q77 84 87 74L93 90Q73 98 59 80Z"/>
        <path d="M58 82C65 105 71 112 70 128L83 142Q92 123 99 101L93 89Q76 97 58 82Z"/>
        <path d="M98 105C93 123 84 136 83 142Q94 151 100 158L100 104Z"/>
        <path d="M65 96Q84 109 93 98Q87 111 82 129C81 116 73 114 65 96Z" stroke="none" fill="#103c4c" opacity=".10"/>
      </g>
      <path fill={fill("core")} d="M70 120Q72 137 66 151L81 150L84 139Z"/>
      <path d="M70 132Q86 137 100 157L100 169L68 164Z"/>

      {/* Gluteus, lateral and medial hamstrings, knee and calf */}
      <g fill={fill("legs")} data-role={tone("legs")} data-muscle="legs">
        <path d="M68 143Q58 157 59 180Q70 157 87 150Z"/>
        <path d="M99 157Q93 149 80 152C68 156 58 173 60 184Q73 196 99 186Z"/>
        <path d="M60 183C56 193 59 215 68 239L71 253L78 246C76 220 78 201 87 189Q68 191 60 183Z"/>
        <path d="M87 189C74 200 74 218 77 241L84 258Q85 223 96 195L98 186Z"/>
        <path d="M98 187C102 206 90 222 92 235Q91 248 84 255Q85 214 98 187Z"/>
        <path d="M70 241Q76 240 82 249L91 236Q86 256 89 269L74 281L70 261Z"/>
        <path d="M71 251C62 270 61 283 68 301L74 326L80 323Q76 296 81 267Z"/>
        <path d="M81 253Q89 254 91 273C93 286 84 300 79 303Q72 278 81 253Z"/>
        <path d="M84 292Q79 300 78 310L77 326L84 330Q81 312 84 292Z"/>
      </g>
      <path d="M74 319L83 319L86 334Q89 343 87 352C84 357 77 356 73 353Q67 350 61 350Q57 347 62 343C72 336 74 331 74 319Z"/>
      <path d="M70 341Q83 343 85 335" fill="none"/>
    </g>)}
  </svg>
}
