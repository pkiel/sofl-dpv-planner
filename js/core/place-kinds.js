// The kinds of place on the map, and what the Save location form asks about each.
//   color     class of its dot in lists and the legend
//   material  the "what is it" question; since: the "what year" question, with the verb popups use
export const KINDS = {
  wreck: {
    label: "Wreck",
    color: "wreck",
    material: { label: "Type of vessel", hint: "Freighter, barge, tug" },
    since: { label: "Year sunk", verb: "sunk" }
  },
  artificial: {
    label: "Artificial reef",
    color: "reef",
    material: { label: "Material", hint: "Concrete modules, rock, tires" },
    since: { label: "Year placed", verb: "placed" }
  },
  reef: {
    label: "Natural reef",
    color: "natural",
    material: { label: "Type of reef", hint: "Ledge, patch reef, spur and groove" }
  },
  coral: {
    label: "Corals",
    color: "coral",
    material: { label: "Species", hint: "Staghorn, elkhorn, pillar coral" },
    since: { label: "Year seen", verb: "seen" }
  }
};
