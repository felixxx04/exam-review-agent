"use client";

import { useState } from "react";

// Match digits by place so 19 → 20 rolls both columns in the same direction.
export function RollingNumber({ value }: { value: number }) {
  const [frame, setFrame] = useState({ from: value, to: value });
  if (!Object.is(frame.to, value)) setFrame({ from: frame.to, to: value });

  const digits = String(value);
  const previous = String(frame.from);
  return (
    <span className="rolling-number">
      <span className="sr-only">{digits}</span>
      <span aria-hidden="true" className="rolling-columns">
        {Array.from(digits, (digit, index) => {
          const place = digits.length - index;
          const old = previous.at(-place) ?? "";
          return (
            <span className="rolling-place" key={place}>
              <span
                key={digit}
                data-digit={digit}
                data-from={old !== digit ? old : undefined}
                data-down={value < frame.from}
              />
            </span>
          );
        })}
      </span>
    </span>
  );
}
