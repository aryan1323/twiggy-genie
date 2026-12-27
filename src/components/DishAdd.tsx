"use client";
import { Stepper } from "./CartPanel";
import { flyToCart } from "./motion";
import { useStore } from "./Shell";

/** "Add" until the dish is in the cart, then a quantity control. */
export function DishAdd({ dish }: { dish: { dish_id: string; name: string } }) {
  const { cart, add } = useStore(), line = cart.items.find((i) => i.dish_id === dish.dish_id);
  return line ? <Stepper id={dish.dish_id} name={dish.name} quantity={line.quantity} /> : (
    <button className="add" aria-label={`Add ${dish.name}`} onClick={async (e) => { const photo = e.currentTarget.closest(".dish-group, .dish-hits li, .pick, .dish-sheet")?.querySelector(".photo"); if (await add(dish)) flyToCart(photo); }}>Add</button>
  );
}
