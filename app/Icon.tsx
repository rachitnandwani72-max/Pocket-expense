// One drawn icon set: 24px grid, 1.8 stroke, round caps. Sized by the surrounding text.
const paths = {
  menu: "M4 7h16M4 12h16M4 17h16",
  home: "M4 11.5 12 4l8 7.5M6 10v9h12v-9M10 19v-5h4v5",
  list: "M8 7h12M8 12h12M8 17h12M4 7h.01M4 12h.01M4 17h.01",
  chart: "M5 20V10M12 20V4M19 20v-7",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  chevronRight: "m9 6 6 6-6 6",
  chevronLeft: "m15 6-6 6 6 6",
  chevronDown: "m6 9 6 6 6-6",
  filter: "M4 6h16M7 12h10M10 18h4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  check: "m5 12.5 4.5 4.5L19 7.5",
  alert: "M12 9v4.5M12 17h.01M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z",
  shield: "M12 3 5 6v6c0 4.2 2.9 7.4 7 9 4.1-1.6 7-4.8 7-9V6l-7-3Z",
  download: "M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14",
  repeat: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4",
  tag: "M3 12V4h8l10 10-8 8L3 12ZM7.5 8h.01",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  incoming: "M7 17 17 7M9 7h8v8",
  wallet: "M4 7a2 2 0 0 1 2-2h11v4M4 7v10a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V10a1 1 0 0 0-1-1H6a2 2 0 0 1-2-2ZM16 14h.01",
  calculator: "M6 3h12v18H6V3ZM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4",
  empty: "M4 13h4l1.5 3h5L16 13h4M4 13l2.5-8h11L20 13v6H4v-6Z",
  calendar: "M4 6h16v14H4V6ZM4 10h16M8 3v4M16 3v4",
  trip: "M4 8h16v11H4V8ZM9 8V5h6v3M4 13h16",
  share: "M12 3v12M7 8l5-5 5 5M5 13v7h14v-7",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6 6 0 0 1 3 5.5",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  minus: "M5 12h14",
  contactless: "M8.5 8.5a5 5 0 0 1 0 7M12 6a8.5 8.5 0 0 1 0 12M15.5 3.5a12 12 0 0 1 0 17",
  grid: "M4 4h7v7H4V4ZM13 4h7v7h-7V4ZM4 13h7v7H4v-7ZM13 13h7v7h-7v-7Z",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  edit: "M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4",
  // Bottom bar, as drawn in the Option C design
  navHome: "M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  navEntries: "M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1",
  navTrips: "M3 12l7-2 4-7 2 1-2 6 6 1 1 3-8 1-3 5-2-1 1-5-5-1z",
  navReports: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  menuShort: "M4 7h16M4 12h16M4 17h10",
  otherList: "M4 6h16M4 12h16M4 18h10M17 16l2 2 2-2",
  info: "M12 8h.01M11 12h1v5h1M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  backspace: "M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7 6-7ZM12 9l6 6M18 9l-6 6",
  // Categories
  catFood: "M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 2-3 4-3 7h3v11",
  catTravel: "M3 13l2-6h14l2 6v4H3zM5 17v2M19 17v2M7 13h.01M17 13h.01",
  catShopping: "M6 7h12l-1 14H7zM9 7a3 3 0 0 1 6 0",
  catBills: "M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 8h6M9 12h6M9 16h3",
  catRent: "M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  catHealth: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  catRecharge: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  catPetrol: "M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3",
  catInvest: "M3 17l6-6 4 4 8-8M15 7h6v6",
  catOther: "M5 12h.01M12 12h.01M19 12h.01",
  catGift: "M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7c-2-4-6-3-5 0M12 7c2-4 6-3 5 0",
  catEducation: "M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5",
  catScooter: "M5 18a2 2 0 1 0 0-.01M19 18a2 2 0 1 0 0-.01M5 18l4-7h6l4 7M12 11V7h3",
  catMountain: "M3 20l6-10 4 6 3-4 5 8z",
  catWork: "M4 7h16v13H4zM9 7V4h6v3",
  catEntertainment: "M4 5h16v12H4zM8 21h8M10 9l5 3-5 3z",
  catPet: "M8 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM5 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM19 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM12 12c-3 0-5 4-5 6 0 2 2 2 5 1 3 1 5 1 5-1 0-2-2-6-5-6Z",
} as const;

export type IconName = keyof typeof paths;

const categoryRules: [RegExp, IconName][] = [
  [/food|grocer|restaurant|dining|eat|meal|lunch|dinner|snack|cafe|coffee/, "catFood"],
  [/petrol|fuel|diesel|cng/, "catPetrol"],
  [/travel|cab|taxi|transport|uber|ola|metro|bus|train|flight|commute|auto/, "catTravel"],
  [/shop|cloth|apparel|fashion/, "catShopping"],
  [/bill|electric|utility|water|gas|wifi|broadband/, "catBills"],
  [/rent|house|home|housing|maintenance/, "catRent"],
  [/health|medic|doctor|pharma|hospital|gym|fitness/, "catHealth"],
  [/recharge|phone|mobile|internet|data/, "catRecharge"],
  [/invest|sip|fund|stock|share|fd|deposit|gold/, "catInvest"],
  [/gift|donat|charity/, "catGift"],
  [/educat|school|college|course|book|tuition|class/, "catEducation"],
  [/movie|entertain|netflix|subscri|game|music|ott/, "catEntertainment"],
  [/pet|dog|cat\b/, "catPet"],
  [/work|office|business/, "catWork"],
  [/^other$/, "catOther"],
];

/** The line icon for a category name; saved categories fall back to a tag. */
export function categoryIconName(category: string): IconName {
  const key = category.trim().toLocaleLowerCase();
  return categoryRules.find(([pattern]) => pattern.test(key))?.[1] ?? "tag";
}

export function CategoryIcon({ name }: { name: string }) {
  return <Icon name={categoryIconName(name)} />;
}

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" || name === "catOther" ? 3 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={paths[name]} />
    </svg>
  );
}
