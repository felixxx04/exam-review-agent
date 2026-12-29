import type { CSSProperties } from "react";

const phrases = ["期末复习，", "从一次", "诊断", "开始"];
const title = phrases.join("");

export function StudyTitle({
  as: Heading,
  id,
}: {
  as: "h1" | "h2";
  id?: string;
}) {
  return (
    <Heading id={id} className="study-title" aria-label={title}>
      {phrases.map((phrase) => (
        <span
          key={phrase}
          aria-hidden="true"
          className={phrase === "诊断" ? "study-mark" : undefined}
        >
          {Array.from(phrase, (character, index) => (
            <span
              key={index}
              style={
                { "--order": title.indexOf(phrase) + index } as CSSProperties
              }
            >
              {character}
            </span>
          ))}
        </span>
      ))}
    </Heading>
  );
}
