"use client";

import { motion } from "motion/react";
import { EASE_OUT_EXPO } from "@/lib/motion";

/**
 * Modern flat vector-style illustration adapted to #Restro restaurant & staff operations.
 * Uses CSS design tokens so surfaces, strokes, and accents adapt cleanly in both themes.
 */
export function RestroIllustration({ className }: { className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
      className={className}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 440 360"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-auto w-full select-none"
      >
        {/* Flat layered geometric backdrop shapes */}
        <circle
          cx="220"
          cy="184"
          r="138"
          style={{
            fill: "color-mix(in srgb, var(--restro-secondary) 13%, var(--restro-section))",
          }}
        />
        <rect
          x="104"
          y="58"
          width="232"
          height="226"
          rx="116"
          style={{
            fill: "color-mix(in srgb, var(--restro-primary) 9%, var(--restro-section))",
          }}
        />

        {/* Subtle geometric sparkle dots */}
        <circle
          cx="94"
          cy="118"
          r="4"
          fill="var(--restro-secondary)"
          opacity="0.65"
        />
        <circle
          cx="348"
          cy="132"
          r="5"
          fill="var(--restro-primary)"
          opacity="0.55"
        />
        <circle
          cx="334"
          cy="244"
          r="3.5"
          fill="var(--restro-secondary)"
          opacity="0.7"
        />

        {/* Flat botanical foliage accents behind counter */}
        <g opacity="0.9">
          <path
            d="M78 262C66 236 74 210 92 198C104 216 102 242 90 262H78Z"
            style={{
              fill: "color-mix(in srgb, var(--restro-secondary) 32%, var(--restro-section))",
            }}
          />
          <path
            d="M94 262C90 240 100 220 116 212C122 228 116 248 104 262H94Z"
            style={{
              fill: "color-mix(in srgb, var(--restro-primary) 28%, var(--restro-section))",
            }}
          />
          <path
            d="M350 262C340 238 346 214 364 202C374 220 372 244 360 262H350Z"
            style={{
              fill: "color-mix(in srgb, var(--restro-secondary) 30%, var(--restro-section))",
            }}
          />
        </g>

        {/* Stylized flat-vector restaurant staff lead */}
        <g>
          {/* Back hair / silhouette */}
          <circle cx="220" cy="126" r="28" fill="var(--restro-text)" />
          {/* Neck */}
          <rect x="212" y="148" width="16" height="18" rx="8" fill="#E7B89A" />
          {/* Face */}
          <circle cx="220" cy="130" r="22" fill="#F2C9AC" />
          {/* Hair fringe */}
          <path
            d="M198 126C198 112 208 104 221 104C234 104 242 113 242 125C236 118 228 116 219 117C210 118 204 122 198 126Z"
            fill="var(--restro-text)"
          />
          {/* Calm friendly smile & eyes */}
          <circle cx="213" cy="130" r="2" fill="var(--restro-text)" />
          <circle cx="227" cy="130" r="2" fill="var(--restro-text)" />
          <path
            d="M215 139C217.5 141.5 222.5 141.5 225 139"
            stroke="var(--restro-text)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* Shirt / hospitality jacket */}
          <path
            d="M168 258V204C168 180 187 162 211 162H229C253 162 272 180 272 204V258H168Z"
            fill="var(--restro-card)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          {/* Apron body */}
          <path
            d="M186 184H254L259 258H181L186 184Z"
            fill="var(--restro-primary)"
          />
          {/* Apron straps */}
          <path
            d="M192 165L190 186M248 165L250 186"
            stroke="var(--restro-primary)"
            strokeWidth="6"
            strokeLinecap="round"
          />
          {/* Apron pocket & badge */}
          <rect
            x="202"
            y="214"
            width="36"
            height="22"
            rx="6"
            fill="var(--restro-secondary)"
            opacity="0.92"
          />
          <rect
            x="232"
            y="194"
            width="14"
            height="8"
            rx="4"
            fill="var(--restro-card)"
            opacity="0.9"
          />

          {/* Staff hands holding operations tablet */}
          <rect
            x="176"
            y="206"
            width="52"
            height="38"
            rx="8"
            transform="rotate(-8 176 206)"
            fill="var(--restro-text)"
          />
          <rect
            x="181"
            y="210"
            width="42"
            height="30"
            rx="5"
            transform="rotate(-8 181 210)"
            fill="var(--restro-card)"
          />
          <rect
            x="186"
            y="215"
            width="18"
            height="4"
            rx="2"
            transform="rotate(-8 186 215)"
            fill="var(--restro-primary)"
          />
          <rect
            x="187"
            y="223"
            width="28"
            height="4"
            rx="2"
            transform="rotate(-8 187 223)"
            fill="var(--restro-border)"
          />
          <rect
            x="188"
            y="230"
            width="20"
            height="4"
            rx="2"
            transform="rotate(-8 188 230)"
            fill="var(--restro-secondary)"
          />
          <circle cx="176" cy="228" r="7" fill="#F2C9AC" />
          <circle cx="229" cy="221" r="7" fill="#F2C9AC" />
        </g>

        {/* Flat service counter */}
        <g>
          <rect
            x="56"
            y="258"
            width="328"
            height="14"
            rx="7"
            fill="var(--restro-card)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          <rect
            x="72"
            y="272"
            width="296"
            height="28"
            rx="8"
            fill="var(--restro-section)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          <rect
            x="92"
            y="282"
            width="64"
            height="8"
            rx="4"
            fill="var(--restro-primary)"
            opacity="0.85"
          />
          <rect
            x="166"
            y="282"
            width="28"
            height="8"
            rx="4"
            fill="var(--restro-secondary)"
            opacity="0.85"
          />

          {/* Service cloche on counter */}
          <path
            d="M286 258C286 239 301 226 318 226C335 226 350 239 350 258H286Z"
            fill="var(--restro-card)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          <circle cx="318" cy="222" r="4" fill="var(--restro-secondary)" />
          <path
            d="M280 258H356"
            stroke="var(--restro-secondary)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          {/* Subtle warm steam curves */}
          <path
            d="M310 212C308 206 312 201 310 195M324 212C322 206 326 201 324 195"
            stroke="var(--restro-secondary)"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.6"
          />

          {/* Espresso cup on left side of counter */}
          <rect
            x="104"
            y="240"
            width="22"
            height="18"
            rx="5"
            fill="var(--restro-secondary)"
          />
          <path
            d="M126 244H130C132.5 244 134 246 134 248.5C134 251 132.5 253 130 253H126"
            stroke="var(--restro-secondary)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </g>

        {/* Floating Flat UI Card 1: Staff Shift Roster (Top Left) */}
        <motion.g
          animate={{ y: [-4, 4, -4] }}
          transition={{ duration: 6.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="48"
            y="74"
            width="124"
            height="68"
            rx="14"
            fill="var(--restro-card)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          <circle
            cx="70"
            cy="96"
            r="10"
            fill="var(--restro-primary)"
            opacity="0.2"
          />
          <circle cx="70" cy="96" r="5" fill="var(--restro-primary)" />
          <rect
            x="88"
            y="90"
            width="66"
            height="5"
            rx="2.5"
            fill="var(--restro-text)"
            opacity="0.85"
          />
          <rect
            x="88"
            y="100"
            width="44"
            height="4"
            rx="2"
            fill="var(--restro-muted)"
            opacity="0.5"
          />

          {/* Shift progress bars */}
          <rect
            x="62"
            y="118"
            width="96"
            height="6"
            rx="3"
            fill="var(--restro-border)"
          />
          <rect
            x="62"
            y="118"
            width="62"
            height="6"
            rx="3"
            fill="var(--restro-secondary)"
          />
          <rect
            x="62"
            y="129"
            width="76"
            height="4"
            rx="2"
            fill="var(--restro-border)"
            opacity="0.65"
          />
        </motion.g>

        {/* Floating Flat UI Badge 2: Staff Access Shield (Top Right) */}
        <motion.g
          animate={{ y: [3.5, -3.5, 3.5] }}
          transition={{ duration: 5.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="292"
            y="68"
            width="92"
            height="56"
            rx="14"
            fill="var(--restro-card)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          <circle cx="318" cy="96" r="14" fill="var(--restro-primary)" />
          <rect x="313" y="95" width="10" height="8" rx="2" fill="#FFFFFF" />
          <path
            d="M315 95V92.5C315 90.8 316.3 89.5 318 89.5C319.7 89.5 321 90.8 321 92.5V95"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect
            x="340"
            y="89"
            width="32"
            height="5"
            rx="2.5"
            fill="var(--restro-text)"
            opacity="0.82"
          />
          <rect
            x="340"
            y="99"
            width="22"
            height="4"
            rx="2"
            fill="var(--restro-secondary)"
          />
        </motion.g>

        {/* Floating Flat UI Card 3: Kitchen Pass Ready Pill (Mid Right) */}
        <motion.g
          animate={{ y: [-3, 3.5, -3] }}
          transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
        >
          <rect
            x="278"
            y="162"
            width="112"
            height="42"
            rx="12"
            fill="var(--restro-card)"
            stroke="var(--restro-border)"
            strokeWidth="2"
          />
          <circle cx="298" cy="183" r="6" fill="var(--restro-success)" />
          <rect
            x="312"
            y="177"
            width="60"
            height="5"
            rx="2.5"
            fill="var(--restro-text)"
            opacity="0.85"
          />
          <rect
            x="312"
            y="186"
            width="40"
            height="4"
            rx="2"
            fill="var(--restro-muted)"
            opacity="0.55"
          />
        </motion.g>
      </svg>
    </motion.div>
  );
}
