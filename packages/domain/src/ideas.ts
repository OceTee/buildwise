/**
 * The ideas library: named ways to compose a house (a solver `FreeParti` and its knobs), each with the story, moves
 * and the tastes, priorities and households it suits, in BuildWise's own words. Planning principles that recur across
 * good houses, never copies of anyone's plans.
 */
import type { Priority, Purpose, Taste } from './preferences';
import type { FreeParti } from './solver';

export interface DesignIdea {
  key: string;
  title: string;
  story: string;
  moves: string[];
  parti: FreeParti;
  /** Dining room and kitchen stacked in a kitchen wing (true), in the front row (false), or the seed decides. */
  stacked?: boolean;
  /** Bedrooms down one side of a gallery (single-loaded) rather than both sides of a lobby. */
  single?: boolean;
  /** Only for one storey, only for two, or either. */
  storeys?: 1 | 2;
  /**
   * A two-storey upper floor: the family lounge across the end of the landing (`lounge`), the master suite over the
   * living wing by a gallery over the hall (`over-living`), or bedrooms behind a roof terrace (`terrace`, flat or hidden roofs).
   */
  upper?: 'lounge' | 'over-living' | 'terrace';
  suits: { tastes: Taste[]; priorities: Priority[]; purposes?: Purpose[] };
}

const idea = (key: string, title: string, parti: FreeParti, knobs: Pick<DesignIdea, 'stacked' | 'single' | 'storeys' | 'upper'>, story: string, moves: string[],
  tastes: Taste[], priorities: Priority[], purposes?: Purpose[]): DesignIdea => ({ key, title, parti, ...knobs, story, moves, suits: { tastes, priorities, ...(purposes ? { purposes } : {}) } });

export const DESIGN_IDEAS: DesignIdea[] = [
  idea('quiet-wing', 'Quiet Wing House', 'behind', { stacked: false },
    'Living rooms face the street round a generous entrance hall; the bedrooms sit behind them in a quiet wing of their own, reached by a short lobby, so the day side and the night side never mix.',
    ['A day side and a night side', 'A short bedroom lobby, no corridor', 'Every room on an outside wall'], ['simple', 'modern'], ['privacy'], ['family']),
  idea('kitchen-yard', 'Kitchen Yard House', 'behind', { stacked: true },
    'The kitchen and dining room stand in their own wing on a service yard at the side, with the cooking smells, gas and deliveries kept away from the living room and the front door.',
    ['A kitchen wing on a service yard', 'Dining between kitchen and living', 'A compact frontage for a narrow plot'], ['simple', 'tropical'], ['host'], ['family', 'tenants']),
  idea('gallery-house', 'Gallery House', 'behind', { single: true, storeys: 1 },
    'The bedrooms line one side of a bright gallery, each opening to the garden on the other, so every bedroom gets light and a breeze from two sides.',
    ['Bedrooms along a gallery', 'Cross-ventilation in every bedroom', 'A long garden elevation'], ['tropical', 'modern'], ['garden']),
  idea('garden-court', 'Garden Court House', 'offset', { stacked: false },
    'The bedroom wing steps out past the living rooms into an L, wrapping a sheltered garden court that both wings look onto: an outdoor room the street never sees.',
    ['An L round a private court', 'Living and bedrooms both face the court', 'Shelter from the street'], ['tropical', 'modern'], ['garden', 'privacy'], ['family']),
  idea('stepped-wings', 'Stepped Wings House', 'offset', { stacked: true },
    'Three volumes step back from the street, living, kitchen and sleeping, each with its own roof, so the house reads as a small village of rooms rather than one box.',
    ['Three stepped volumes', 'A roof for each wing', 'A garden corner at every step'], ['modern', 'grand'], ['garden']),
  idea('breezeway', 'Breezeway Pavilions', 'pavilion', { stacked: false },
    'Living and sleeping are two pavilions across a garden court, joined by a short covered breezeway: air moves through every room, and the court is the heart of the house.',
    ['Two pavilions', 'A covered breezeway', 'A garden court between'], ['tropical', 'simple'], ['garden', 'privacy']),
  idea('courtyard-retreat', 'Courtyard Retreat', 'pavilion', { stacked: true },
    'You arrive in the living pavilion; the private house waits across a courtyard, reached by a gallery. Guests stay on the near side, the family lives on the far side.',
    ['Arrival pavilion', 'A courtyard threshold', 'A private house beyond'], ['grand', 'tropical'], ['privacy', 'host']),
  idea('long-veranda', 'Long Veranda House', 'side-wing', { stacked: false },
    'A long, low house across the width of the plot: the entrance in the middle, living rooms one side, bedrooms the other, every room opening onto the garden behind.',
    ['A long low frontage', 'Entrance at the centre', 'Every room to the garden'], ['tropical', 'simple'], ['garden', 'host']),
  idea('grand-frontage', 'Grand Frontage House', 'side-wing', { stacked: true },
    'A wide, balanced front with the entrance hall at its heart; the reception rooms open to one side and the family wing to the other, as a formal house should.',
    ['A balanced, wide front', 'A central entrance hall', 'Reception and family wings'], ['grand', 'modern'], ['host']),
  idea('master-retreat', 'Master Retreat House', 'split-wings', { storeys: 1 },
    "The master suite has a wing of its own beside the entrance; the children's bedrooms are in a second wing behind, round a garden court. Parents and children each get their quiet.",
    ['A master wing apart', "A children's wing", 'A court between them'], ['grand', 'modern'], ['privacy'], ['family']),
  idea('family-wings', 'Family Wings House', 'split-wings', { stacked: true, storeys: 1 },
    'Two bedroom wings meet at the entrance hall and hold a garden between them, with the kitchen in its own wing: a sprawling family house that keeps every part close to the heart.',
    ['Two bedroom wings', 'A garden held between', 'Everything meets at the hall'], ['tropical', 'simple'], ['garden', 'privacy'], ['family']),
  // Houses that are not a block with wings: rings, courts and rows of pavilions.
  idea('heart-court', 'Heart Courtyard House', 'court', { stacked: true },
    'The house is a ring round a courtyard open to the sky. You arrive beside it, walk along it under a glazed gallery, and every side of the house, living, kitchen and bedrooms, takes its light and its breeze from the middle.',
    ['An open courtyard in the middle', 'A glazed gallery round it', 'Light and air on two sides of every room'], ['tropical', 'modern', 'grand'], ['garden', 'privacy'], ['family']),
  idea('garden-spine', 'Garden Spine House', 'spine', { storeys: 1 },
    'A glazed gallery runs back through the garden like a covered path. Two pavilions stand off it one after the other, a planted court before each, so the bedrooms have garden on both sides.',
    ['A gallery through the garden', 'Two pavilions off it', 'Two planted courts'], ['tropical', 'modern'], ['garden', 'privacy'], ['family']),
  idea('garden-embrace', 'Garden Embrace House', 'u-court', { storeys: 1, stacked: false },
    'Two wings run back from the living rooms and hold a garden between them, with a gallery along its near side: two sides of family life, the garden always in view.',
    ['Two wings round a garden', 'A gallery facing it', 'A wing on either side'], ['grand', 'tropical'], ['garden', 'host'], ['family']),
  idea('entry-court', 'Entry Court House', 'forecourt', { storeys: 1, stacked: false },
    'You step off the street into a quiet court between two wings. Beyond it a gallery opens to living rooms that lie across the back, away from the road and open to the garden.',
    ['An arrival court', 'Living rooms facing the garden', 'A frontage of two pavilions'], ['grand', 'modern'], ['privacy', 'host']),
  idea('ring', 'Ring House', 'round', { },
    'The rooms stand in a ring round a circular court open to the sky. You come in at the front and a glazed gallery takes you round the garden in the middle, living rooms one way and bedrooms the other; every room looks outwards through its own curve of wall.',
    ['A ring of rooms', 'A circular court', 'A glazed gallery round it'], ['modern', 'grand'], ['garden', 'privacy']),
  idea('arrow', 'Arrow House', 'triangle', { },
    'A house that narrows as it goes back. The living rooms take the wide front, a spine runs behind with bedrooms on either side, and the master suite has the point, with garden on three sides of it.',
    ['A plan that narrows to a point', 'Slanting garden walls', 'The master suite in the tip'], ['modern', 'simple'], ['garden']),
  idea('half-level', 'Half Level House', 'split', { stacked: false },
    'The living rooms stay low by the garden and the bedrooms stand half a level up behind them. A short flight in a glazed link joins the two, so the house climbs with the land and every level sees the next.',
    ['Half a level between day and night', 'A flight of steps in a glazed link', 'A house that suits sloping land'], ['modern', 'tropical'], ['privacy'], ['family']),
  // Upper floors, from principles common to good family houses: the stair arriving in a family lounge, a master suite
  // with its own outlook above the living rooms, an upper floor stepping back behind a terrace over a covered veranda.
  idea('lounge-landing', 'Family Lounge House', 'behind', { stacked: false, storeys: 2, upper: 'lounge' },
    'Upstairs, the stair arrives at a family lounge across the end of the landing, the heart of the bedroom floor where the family gathers in the evening; every bedroom opens off it, the master suite down one side.',
    ['A family lounge at the top of the stair', 'Bedrooms round the lounge', 'Guests stay downstairs'], ['simple', 'grand'], ['host'], ['family']),
  idea('master-above', 'Master Above House', 'behind', { stacked: false, storeys: 2, upper: 'over-living' },
    "The master suite sits above the living room with its own outlook, reached by a gallery over the entrance hall; the children's bedrooms gather round the family lounge in the quieter block behind.",
    ['A master suite above the living room', 'A gallery over the entrance', "Children's rooms round a family lounge"], ['grand', 'modern'], ['privacy'], ['family']),
  idea('sky-terrace', 'Sky Terrace House', 'behind', { stacked: false, storeys: 2, upper: 'terrace' },
    'The bedrooms step back behind a roof terrace laid over the single-storey living wing: a covered room below, an open terrace above, and full-height glass from the bedroom floor onto it.',
    ['A roof terrace over the living wing', 'Bedrooms opening onto it', 'A stepped, layered silhouette'], ['modern', 'tropical'], ['garden', 'host']),
];

export interface IdeaPrefs { taste?: Taste | null; priorities?: Priority[]; purpose?: Purpose | null }

/** How strongly an idea suits the person: 1, plus 2 for their taste, 1.5 per priority and 1 for their household. */
export function ideaWeight(idea: DesignIdea, prefs: IdeaPrefs = {}): number {
  let w = 1;
  if (prefs.taste && idea.suits.tastes.includes(prefs.taste)) w += 2;
  for (const p of prefs.priorities ?? []) if (idea.suits.priorities.includes(p)) w += 1.5;
  if (prefs.purpose && idea.suits.purposes?.includes(prefs.purpose)) w += 1;
  return w;
}

export const ideaByKey = (key: string) => DESIGN_IDEAS.find((i) => i.key === key);

/** The idea a design was drawn from (`free-<seed>-<idea>-…`), or null for the engine's and AI designs. */
export function ideaOf(designId: string): string | null {
  const m = /^free-\d+-(.+?)-\d+s-\d+b/.exec(designId);
  return m && (ideaByKey(m[1]!) || m[1]!.startsWith('mix.')) ? m[1]! : null;
}
