"use client";
import Link from "next/link";
import { useState } from "react";
import type { Browse } from "./Home";
import { Failed, Grid, Skeleton } from "./RestaurantCard";
import { useLoad } from "./Shell";

export function Favourites() {
  const { data, error, reload } = useLoad<Browse>("/api/browse?favourites=1"), [gone, setGone] = useState<string[]>([]);
  const list = data?.restaurants.filter((r) => !gone.includes(r.restaurant_id));
  return (
    <main className="page"><h1>Favourites</h1>
      {error ? <Failed text={error} retry={reload} /> : !list ? <Skeleton n={3} /> : list.length ? <Grid list={list} onFavourite={(id, on) => { if (!on) setGone((g) => [...g, id]); }} />
        : <div className="empty"><h2>No favourites in your city yet</h2><p>Press the heart on a restaurant to keep it here.</p><Link className="primary" href="/">Browse restaurants</Link></div>}
    </main>
  );
}
