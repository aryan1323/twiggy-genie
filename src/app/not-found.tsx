import Link from "next/link";
export default function NotFound() {
  return <main className="blank"><h1>There’s nothing on this page</h1><p>The link may be old or mistyped.</p><Link className="primary" href="/">Go to restaurants</Link></main>;
}
