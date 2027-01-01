// Места заседаний.
export const HEARING_PLACES = [
  {
    value: "ls_city_hall",
    label: "Капитолий города Лос-Сантос",
    genitive: "Капитолия города Лос-Сантос",
    locative: "зале судебных заседаний Капитолия города Лос-Сантос",
  },
  {
    value: "blaine_county_hall",
    label: "Капитолий округа Блэйн",
    genitive: "Капитолия округа Блэйн",
    locative: "зале судебных заседаний Капитолия округа Блэйн",
  },
] as const;

export type HearingPlace = (typeof HEARING_PLACES)[number]["value"];

export const HEARING_PLACE_VALUES = HEARING_PLACES.map((place) => place.value) as [
  HearingPlace,
  ...HearingPlace[],
];

export const hearingPlaceLabel = (value: string | null | undefined): string | null =>
  HEARING_PLACES.find((place) => place.value === value)?.label ?? null;

export const hearingPlaceGenitive = (value: string | null | undefined): string | null =>
  HEARING_PLACES.find((place) => place.value === value)?.genitive ?? null;

export const hearingPlaceLocative = (value: string | null | undefined): string | null =>
  HEARING_PLACES.find((place) => place.value === value)?.locative ?? null;
