export function StudyIllustration() {
  return (
    <svg
      className="study-illustration"
      viewBox="0 0 214 166"
      role="img"
      aria-label="手写笔记和一枝叶签，标记着复习中的重点"
    >
      <path
        className="illustration-leaf"
        d="M177 40C151 14 117 15 101 30c19 25 47 33 76 10Z"
      />
      <path className="illustration-stem" d="M103 46c28-9 50-21 76-31" />
      <path
        className="illustration-leaf"
        d="M164 47c0-22 11-39 28-42 6 20-2 34-22 44Z"
      />
      <path className="illustration-shadow" d="m14 136 132 11 53-33-129-11z" />
      <path className="illustration-book" d="m15 35 113 20 1 91L16 129z" />
      <path className="illustration-page" d="m24 43 94 16 1 73-92-15z" />
      <path className="illustration-page-edge" d="m117 59 11-4 1 91-12-14z" />
      <path className="illustration-page-fold" d="m24 43 5 5-2 69-4-1z" />
      <path className="illustration-ink" pathLength="1" d="m42 62 48 8" />
      <path className="illustration-ink" pathLength="1" d="m41 75 61 10" />
      <path className="illustration-ink muted" pathLength="1" d="m40 88 49 9" />
      <path className="illustration-ink" pathLength="1" d="m39 101 27 5" />
      <path
        className="illustration-underline"
        pathLength="1"
        d="m67 105 34 6"
      />
      <g className="illustration-pen">
        <path
          className="illustration-pencil"
          d="m120 119 46-73 8 6-44 74-13 6z"
        />
        <path className="illustration-pencil-line" d="m130 117 45-68" />
        <path className="illustration-pencil-point" d="m120 132 10-16 8 6z" />
        <path className="illustration-pencil-detail" d="m163 51 8 6" />
      </g>
      <circle cx="155" cy="83" r="3" className="illustration-dot" />
    </svg>
  );
}
