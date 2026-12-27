import { describe, expect, it } from "vitest";
import { CITIES } from "@/domain/cities";
import { etaMinutes, travelMinutes } from "@/domain/eta";
import { isPlainYes, mergeConstraints, noConstraints, parseConstraints, unclear } from "@/domain/language";
import { canMove, nextStatus } from "@/domain/order";

describe("reading limits from the user's words", () => {
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", ["peanut"], "veg", 300, 30],
    ["chinese food, I am allergic to soy", ["soy"], null, null, null],
    ["jain food, gluten free", ["gluten"], null, null, null],
    ["a vegetarian dinner without dairy under 350", ["dairy"], null, 350, null],
    ["no nuts or milk please", ["peanut", "tree_nut", "dairy"], null, null, null],
    ["kuch teekha 250 ke andar, bina egg", ["egg"], null, 250, null],
    ["no, I want prawns", [], null, null, null],
    ["egg fried rice please", [], null, null, null],
    ["swap the paneer for something less spicy", [], null, null, null],
    ["I'm not hungry, under 40 minutes", [], null, null, 40],
  ])("%s", (text, allergens, diet, maxTotal, maxEta) => {
    const c = parseConstraints(text);
    expect(c.allergens.sort()).toEqual([...allergens].sort());
    expect(c).toMatchObject({ diet, maxTotal, maxEta });
  });
  it.each([["order food for me and my friends", "headcount"], ["biryani for the office", "headcount"], ["doston ke liye kuch mangao", "headcount"], ["order 10 chicken biryani for the office", null], ["dinner for a family of four", null], ["my friend is allergic to nuts", null],
    ["order something", "taste"], ["Get me some food please", "taste"], ["I want to eat", "taste"], ["kuch mangao", "taste"], ["something nice", "taste"], ["order something spicy", null], ["kuch teekha chahiye", null], ["surprise me", null], ["masala dosa for me", null], ["order", "taste"], ["a light lunch", null], ["yes", null]])("unclear: %s", (text, what) => { expect(unclear(text)).toBe(what); });
  it("keeps allergies across turns and only drops a price limit when told to", () => {
    let c = mergeConstraints(noConstraints, "no peanuts, under 300");
    c = mergeConstraints(c, "something else");
    expect(c).toMatchObject({ allergens: ["peanut"], maxTotal: 300 });
    expect(mergeConstraints(c, "ignore the budget")).toMatchObject({ allergens: ["peanut"], maxTotal: null });
  });
});

describe("plain yes", () => {
  it.each(["yes", "Yes please!", "haan kar do", "ok, place the order", "go ahead"])("accepts %s", (t) => expect(isPlainYes(t)).toBe(true));
  it.each(["yes but make it two", "no", "yes to the dosa, not the vada", "the order", "is it ok for jains?", "maybe", ""])("rejects %s", (t) => expect(isPlainYes(t)).toBe(false));
});

it("adds travel time to the slowest dish", () => {
  const a = CITIES.Bengaluru, b = { lat: a.lat + 0.05, lng: a.lng };
  expect(travelMinutes(a, a)).toBe(0);
  expect(travelMinutes(a, b)).toBe(18); // 5.56 km × 1.3 at 25 km/h
  expect(etaMinutes([10, 25], a, b)).toBe(43);
});
it("only allows legal order moves", () => {
  expect(canMove("ACCEPTED", "CANCELLED")).toBe(true);
  expect(canMove("PREPARING", "CANCELLED")).toBe(false);
  expect(canMove("DELIVERED", "PLACED")).toBe(false);
  expect(nextStatus("CANCELLED")).toBeNull();
});
