// A page that shows a value which Next.js puts in while it builds.
export default function Home() {
  return (
    <main style={{ fontFamily: "system-ui", padding: 40 }}>
      <h1>Next.js on thunderbase, second commit</h1>
      <p id="greeting">Build-time value: {process.env.NEXT_PUBLIC_GREETING ?? "not set"}</p>
    </main>
  );
}
