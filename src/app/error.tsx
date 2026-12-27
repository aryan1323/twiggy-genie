"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="blank"><h1>This page didn’t load</h1><p>Your cart and orders are safe. Try again in a moment.</p><button className="primary" onClick={reset}>Try again</button></main>;
}
