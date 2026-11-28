/**
 * Line-art schematic of a downdraft gasifier (conceptual, not to scale).
 * Zone order top to bottom follows the standard downdraft arrangement:
 * drying, pyrolysis, oxidation (air nozzles at the throat), reduction.
 */
const ZONES = [
  { key: "drying", label: "Drying", y0: 70, y1: 118, color: "var(--color-zone-drying)" },
  { key: "pyrolysis", label: "Pyrolysis", y0: 118, y1: 172, color: "var(--color-zone-pyrolysis)" },
  { key: "oxidation", label: "Oxidation", y0: 172, y1: 214, color: "var(--color-zone-oxidation)" },
  { key: "reduction", label: "Reduction", y0: 214, y1: 262, color: "var(--color-zone-reduction)" },
];

export function ReactorSchematic({ className = "" }: { className?: string }) {
  const stroke = "var(--color-border-strong)";
  return (
    <svg viewBox="0 0 440 340" className={className} role="img" aria-label="Schematic of a downdraft gasifier with drying, pyrolysis, oxidation and reduction zones">
      <defs>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke={stroke} strokeOpacity="0.35" strokeWidth="1" />
        </pattern>
        <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--color-accent-2)" />
        </marker>
        <marker id="arrow-feed" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--color-accent)" />
        </marker>
      </defs>

      {/* Zone bands inside the vessel */}
      {ZONES.map((z) => (
        <g key={z.key}>
          <rect x="182" y={z.y0} width="96" height={z.y1 - z.y0} fill={z.color} fillOpacity="0.07" />
          <line x1="182" x2="278" y1={z.y1} y2={z.y1} stroke={z.color} strokeOpacity="0.35" strokeDasharray="2 3" />
          <line x1="150" x2="176" y1={(z.y0 + z.y1) / 2} y2={(z.y0 + z.y1) / 2} stroke={z.color} strokeOpacity="0.8" />
          <circle cx="176" cy={(z.y0 + z.y1) / 2} r="2" fill={z.color} />
          <text x="144" y={(z.y0 + z.y1) / 2 + 3.5} textAnchor="end" className="num" fontSize="10" letterSpacing="1.2" fill={z.color}>
            {z.label.toUpperCase()}
          </text>
        </g>
      ))}

      {/* Feed inlet */}
      <path d="M214 14 V48" stroke="var(--color-accent)" strokeWidth="1.2" markerEnd="url(#arrow-feed)" />
      <text x="222" y="22" className="num" fontSize="9" fill="var(--color-accent)" letterSpacing="1">BIOMASS FEED</text>
      <path d="M200 50 h28" stroke={stroke} strokeWidth="1.5" />

      {/* Vessel shell with hatched wall */}
      <path d="M174 54 V300 M286 54 V300" stroke={stroke} strokeWidth="1.5" />
      <rect x="168" y="54" width="6" height="246" fill="url(#hatch)" />
      <rect x="286" y="54" width="6" height="246" fill="url(#hatch)" />
      <path d="M168 54 H200 M228 54 H292" stroke={stroke} strokeWidth="1.5" />

      {/* Throat (hearth constriction) */}
      <path d="M182 176 L206 206 L206 222 L182 252" fill="none" stroke={stroke} strokeWidth="1.5" />
      <path d="M278 176 L254 206 L254 222 L278 252" fill="none" stroke={stroke} strokeWidth="1.5" />

      {/* Gasifying agent enters at the throat (oxidation zone) */}
      <path d="M330 194 H258" stroke="var(--color-accent-2)" strokeWidth="1.2" markerEnd="url(#arrow)" />
      <text x="334" y="190" className="num" fontSize="9" fill="var(--color-accent-2)" letterSpacing="1">AIR / O₂ / STEAM</text>

      {/* Grate */}
      <path d="M182 266 H278" stroke={stroke} strokeWidth="1.2" strokeDasharray="4 3" />
      <text x="282" y="262" className="num" fontSize="8" fill="var(--color-text-secondary)" letterSpacing="1">GRATE</text>

      {/* Gas outlet */}
      <path d="M286 284 H352" stroke="var(--color-accent-2)" strokeWidth="1.2" markerEnd="url(#arrow)" />
      <text x="300" y="278" className="num" fontSize="9" fill="var(--color-accent-2)" letterSpacing="1">SYNGAS</text>

      {/* Ash pit */}
      <path d="M174 300 H286" stroke={stroke} strokeWidth="1.5" />
      <path d="M214 300 V326" stroke="var(--color-text-secondary)" strokeWidth="1.2" markerEnd="url(#arrow)" />
      <text x="222" y="326" className="num" fontSize="9" fill="var(--color-text-secondary)" letterSpacing="1">ASH / CHAR</text>

      {/* Gas flow direction (downdraft) */}
      {[96, 140].map((y) => (
        <path key={y} d={`M230 ${y} v14`} stroke="var(--color-text-secondary)" strokeOpacity="0.6" strokeWidth="1" markerEnd="url(#arrow)" />
      ))}

      {/* Dimension line */}
      <path d="M400 54 V300" stroke={stroke} strokeOpacity="0.5" strokeWidth="0.8" />
      <path d="M394 54 H406 M394 300 H406" stroke={stroke} strokeOpacity="0.5" strokeWidth="0.8" />
      <text x="410" y="180" className="num" fontSize="8" fill="var(--color-text-secondary)" transform="rotate(90 410 180)" textAnchor="middle" letterSpacing="1">
        NOT TO SCALE
      </text>
    </svg>
  );
}
