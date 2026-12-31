// Pictures for emails: a snack with a glass of chai beside it, made from the drawings of the guest app, which
// most mail programs can't show. By the dish's id in Manage Items, so a new name keeps the picture.
const CHAI = "c110eb58-57a2-4941-bc33-4e5337ee2e4a";
const files: Record<string, string> = {
  "55cc5a20-7437-463d-9719-fb5e4777963f": "veg-maggi",
  "6b3ff587-1424-43aa-bc3c-2e9e19e77d8b": "egg-maggi",
  "42f6001c-eba0-4193-9fec-a7f3398263d0": "plain-maggi",
  "d3022276-29c3-4a8d-8e07-1c643df423a4": "sandwich",
  "f541d416-77d0-42f6-aabf-17ecf0f6824e": "sandwich-nonveg",
  "040bd577-1b7f-43eb-b40f-4d684e3eb496": "bread-butter",
  "f86aa819-51e4-4af9-a3b2-c0fbbd5ba4e8": "french-fries",
  "74ed5538-3ddc-43f9-a92f-4521a2d14564": "mix-pakora",
  "ec47e466-2fb2-4c12-9ce3-0293c73ad0c6": "paneer-pakora",
  "f208c27d-b591-47e5-a226-015aada9e722": "fried-chicken",
  "61b228f8-4b5a-46f2-a905-f43d0701febb": "omelette",
  "3301e048-3d7f-4a6d-adf9-4cb2b4005c5a": "boiled-eggs",
  "ee6ec02f-14d2-46b3-a5ea-d0ce49522288": "fried-eggs",
  "25c23b99-e4df-49f4-8e2d-018ce58853e8": "plain-omelette",
  "8eb29ae9-160f-45a2-a361-d12804950e16": "cheese-omelette",
  "8f8294ef-08f4-46e5-ac9b-bb6e5cefb992": "poached-eggs",
  "99c66981-029a-4c57-9ff3-eb2f3f8efc3a": "scrambled-eggs",
  "ee98c3db-089f-4844-bf84-b92a6a92d4e6": "aloo-paratha",
  "2670c5bd-304b-4091-b5c6-a1ad5008c5c0": "dal-chapati",
  "c6e00e05-4680-40c4-91f9-a05775f6610f": "paneer",
  "f6c11c04-6897-4fc5-9aa4-11683220f177": "egg-curry",
  "ebad329b-849f-49c6-87ab-d93abefd6076": "veg-pulao",
  "1d9f7c08-8684-4d03-896d-ab7b4a15363c": "khichdi",
  "9a944c92-5967-4ef2-b53a-01185174752d": "chicken-maggi",
  "f7ef0651-55e9-4962-a448-bb484d21e38e": "veg-noodles",
};

// Where it lies in the guest app. Null for a dish without one, and when something else than chai is free.
export const pictureWithChai = (dish_id: string, free_id: string): string | null =>
  free_id === CHAI && files[dish_id] ? `/dishes/with-chai/${files[dish_id]}.png` : null;
