// Builds the wall of work that surrounds the title card.
//
// Three kinds of tile sit in the wall:
//
//   image  a row with a picture. The photo fills the tile.
//   code   a program with no picture. The tile shows the row's own snippet,
//          or a short sample of its language. It is always square.
//   panel  a piece with no picture and no code. The tile shows a color.
//
// Every tile snaps to a square grid and spans a whole number of cells, so the
// edges line up and the gutter stays the same everywhere. Cells fill in order
// of distance from the center, which grows the wall outward from the title.
//
// The order of the tiles is the order of the cells, so the rows of the
// database take the cells nearest the card. A wall wider than the database
// fills the rest with empty panels, and those land on the outside.

import { buildCodeBlock } from './code-tile.js';
import { readImages, previewKey } from '../shared/row.js';
import { api } from '../api.js';

const CELL = 177; // px, one grid unit
const GAP = 3; // px of page showing between two tiles
const FIELD_SCALE_X = 2.4; // field width, in screens
const FIELD_SCALE_Y = 2.8; // field height, in screens
const CELLS_PER_TILE = 3; // grid cells to hold for each tile, gaps included
const EDGE_OPACITY = 0.72; // opacity of the outermost tiles
const LARGE_FIRST = 3; // tiles nearest the card that prefer a big shape

// How many tiles the wall may draw. js/home.js puts a slider on these three
// numbers, so index.html carries none of them.
//
// A wall below the minimum reads as a handful of pictures rather than a wall.
// A wall above the maximum asks the browser to lay out more tiles than a
// visitor can look at.
export const TILE_RANGE = { min: 20, max: 250, start: 125 };

// Tile footprints in cells, [cols, rows], grouped by the shape of the image
// they can hold. A photo only ever lands in a tile of its own orientation, so
// object-fit crops the edges rather than cutting the subject in half.
//
// Repeats act as weights, so the middle sizes are common. No shape goes past
// two to one, because a longer band reads as a strip rather than a picture.
const SHAPES = {
    landscape: [
        [2, 1],
        [2, 1],
        [3, 2],
        [3, 2],
        [3, 2],
        [4, 3],
        [4, 3],
        [4, 2],
    ],
    portrait: [
        [1, 2],
        [1, 2],
        [2, 3],
        [2, 3],
        [2, 3],
        [3, 4],
        [3, 4],
        [2, 4],
    ],
    square: [
        [1, 1],
        [1, 1],
        [1, 1],
        [2, 2],
        [2, 2],
        [2, 2],
        [3, 3],
    ],
    // A block of code needs room to read, so one cell is too small.
    code: [
        [2, 2],
        [2, 2],
        [2, 2],
        [3, 3],
    ],
};

// An image inside these ratios reads as square, so a square tile suits it.
const SQUARE_LOW = 0.9;
const SQUARE_HIGH = 1.1;

// Biggest first, for the few tiles closest to the card.
const LARGE_SHAPES = Object.fromEntries(
    Object.entries(SHAPES).map(([kind, list]) => [
        kind,
        [...list].sort((a, b) => b[0] * b[1] - a[0] * a[1]),
    ])
);

const KINDS = ['landscape', 'portrait', 'square'];

// The orientation of one database row.
//
// A photo takes the shape of its pixels. A panel takes the shape its row asks
// for, or a varied one. A row with no size at all reads as square, which
// crops either orientation the least.
function shapeKind(entry, random) {
    // A block of code reads best in a square, and never in one cell.
    if (tileKind(entry) === 'code') return 'code';

    if (tileKind(entry) === 'panel') {
        return KINDS.includes(entry.shape)
            ? entry.shape
            : KINDS[Math.floor(random() * KINDS.length)];
    }

    // The cover decides the shape, because the tile shows the cover.
    const cover = readImages(entry)[0];
    if (!cover || !cover.width || !cover.height) return 'square';

    const ratio = cover.width / cover.height;
    if (ratio <= SQUARE_LOW) return 'portrait';
    if (ratio >= SQUARE_HIGH) return 'landscape';
    return 'square';
}

// Panel colors live in css/tokens.css as --blank-1 .. --blank-N. A row may
// name one with a `panelColor` number. Otherwise the wall picks one.
const PANEL_COLORS = 8;

// What the wall should draw for one row.
//
// A picture always wins, whatever the kind, because a code project with a
// screenshot should show the screenshot.
function tileKind(entry) {
    if (!entry) return 'panel';
    if (readImages(entry).length > 0) return 'image';
    return entry.kind === 'code' ? 'code' : 'panel';
}

// Deterministic PRNG, so the wall stays put between renders.
function mulberry32(seed) {
    return function random() {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function createGrid(cols, rows) {
    const taken = new Uint8Array(cols * rows);

    return {
        cols,
        rows,
        isFree(col, row) {
            return (
                col >= 0 && row >= 0 && col < cols && row < rows && taken[row * cols + col] === 0
            );
        },
        fits(col, row, w, h) {
            if (col + w > cols || row + h > rows) return false;

            for (let r = row; r < row + h; r++)
                for (let c = col; c < col + w; c++) if (taken[r * cols + c]) return false;

            return true;
        },
        occupy(col, row, w, h) {
            for (let r = row; r < row + h; r++)
                for (let c = col; c < col + w; c++) taken[r * cols + c] = 1;
        },
    };
}

// Cell span the title card needs, rounded up so its content always fits.
//
// The wall writes the snapped size back onto the card, so this must answer
// the same span when it reads that size again. It does: a span of N cells
// measures N * CELL - GAP, and that rounds up to N.
function cardSpan(cardRect) {
    return {
        cols: Math.max(1, Math.ceil(cardRect.w / CELL)),
        rows: Math.max(1, Math.ceil(cardRect.h / CELL)),
    };
}

// Take the card's cells out of the grid and return its geometry. The card is
// laid out as one more tile, so it leaves a gap in the wall instead of
// covering it.
function placeCard(grid, span) {
    const col = (grid.cols - span.cols) / 2;
    const row = (grid.rows - span.rows) / 2;

    grid.occupy(col, row, span.cols, span.rows);

    return {
        x: (col - grid.cols / 2) * CELL,
        y: (row - grid.rows / 2) * CELL,
        w: span.cols * CELL - GAP,
        h: span.rows * CELL - GAP,
    };
}

// Cell indices, nearest the center first. That order decides the fill.
function cellsByDistance(cols, rows) {
    const cells = [];

    for (let row = 0; row < rows; row++)
        for (let col = 0; col < cols; col++)
            cells.push({
                col,
                row,
                distance: Math.hypot((col + 0.5 - cols / 2) * CELL, (row + 0.5 - rows / 2) * CELL),
            });

    return cells.sort((a, b) => a.distance - b.distance);
}

// Pick a shape of the right orientation that fits this cell. The first few
// tiles take the largest one, so a small collection still has a focal point.
//
// Returns null when no shape of that orientation fits. The caller then leaves
// the cell empty, because a wrong shape would crop the photo badly.
function chooseShape(grid, col, row, random, placed, kind) {
    if (placed < LARGE_FIRST) {
        for (const [w, h] of LARGE_SHAPES[kind]) {
            if (grid.fits(col, row, w, h)) return [w, h];
        }
    }

    const list = SHAPES[kind];
    const start = Math.floor(random() * list.length);

    for (let i = 0; i < list.length; i++) {
        const [w, h] = list[(start + i) % list.length];
        if (grid.fits(col, row, w, h)) return [w, h];
    }

    return null;
}

// `kinds` holds the orientation wanted by each tile, in placement order. A
// cell that cannot hold the next tile's orientation stays empty, and the tile
// waits for a cell that can.
function layOutTiles(grid, random, kinds) {
    const { cols, rows } = grid;
    const tiles = [];

    const place = (cell, w, h) => {
        grid.occupy(cell.col, cell.row, w, h);
        tiles.push({
            x: (cell.col - cols / 2) * CELL,
            y: (cell.row - rows / 2) * CELL,
            w: w * CELL - GAP,
            h: h * CELL - GAP,
            distance: Math.hypot(
                (cell.col + w / 2 - cols / 2) * CELL,
                (cell.row + h / 2 - rows / 2) * CELL
            ),
        });
    };

    const cells = cellsByDistance(cols, rows);

    for (const cell of cells) {
        if (tiles.length >= kinds.length) break;
        if (!grid.isFree(cell.col, cell.row)) continue;

        const shape = chooseShape(
            grid,
            cell.col,
            cell.row,
            random,
            tiles.length,
            kinds[tiles.length]
        );
        if (shape) place(cell, shape[0], shape[1]);
    }

    // A second sweep for anything the first pass could not seat. It uses the
    // smallest shape of the right orientation, so the crop stays honest.
    for (const cell of cells) {
        if (tiles.length >= kinds.length) break;
        if (!grid.isFree(cell.col, cell.row)) continue;

        const kind = kinds[tiles.length];
        const smallest = [...SHAPES[kind]].sort((a, b) => a[0] * a[1] - b[0] * b[1])[0];
        if (grid.fits(cell.col, cell.row, smallest[0], smallest[1])) {
            place(cell, smallest[0], smallest[1]);
        }
    }

    if (tiles.length < kinds.length) {
        console.warn(`The wall seated ${tiles.length} of ${kinds.length} tiles.`);
    }

    return tiles;
}

// True when the window shows this tile before any pan. The wall reaches well
// past the window, so only these tiles load at once.
function onFirstScreen(tile) {
    const halfWidth = window.innerWidth / 2 + CELL;
    const halfHeight = window.innerHeight / 2 + CELL;

    return (
        tile.x < halfWidth &&
        tile.x + tile.w > -halfWidth &&
        tile.y < halfHeight &&
        tile.y + tile.h > -halfHeight
    );
}

// `near` says the first screen shows this tile. `covers` collects the picture
// elements of those tiles, so the loading cover can wait for them. `onSelect`
// takes the row of a clicked tile.
function buildTile(
    tile,
    entry,
    maxDistance,
    random,
    { near = false, covers = null, onSelect = null } = {}
) {
    const fade = Math.min(1, tile.distance / maxDistance);
    const opacity = 1 - fade * (1 - EDGE_OPACITY);

    const figure = document.createElement('figure');
    figure.className = 'tile';
    figure.style.cssText = [
        `--x:${Math.round(tile.x)}px`,
        `--y:${Math.round(tile.y)}px`,
        `--w:${tile.w}px`,
        `--h:${tile.h}px`,
        `--o:${opacity.toFixed(2)}`,
    ].join(';');

    const kind = tileKind(entry);

    // A tile stands for a row, so a click opens that row. An offline wall
    // holds placeholders with no id, and those answer to nothing.
    //
    // #mosaic is aria-hidden, so the wall never enters the tab order. The
    // gallery search page is the path a keyboard reaches.
    if (onSelect && entry && entry.id) {
        figure.addEventListener('click', () => onSelect(entry));
    }

    if (kind === 'image') {
        // The small copy, when the row has one. The wall never needs more.
        const cover = readImages(entry)[0];
        const img = document.createElement('img');
        img.src = api.imageUrl(previewKey(cover));
        img.alt = entry.name || '';
        // A tile the first screen shows must not wait for a scroll that never
        // comes. Everything further out stays lazy.
        img.loading = near ? 'eager' : 'lazy';
        img.decoding = 'async';
        img.draggable = false;
        figure.appendChild(img);
        if (near && covers) covers.push(img);
        return figure;
    }

    if (kind === 'code') {
        figure.classList.add('is-code');
        figure.appendChild(buildCodeBlock(entry));
        if (entry.name) figure.setAttribute('aria-label', entry.name);
        return figure;
    }

    // A panel. The row may name a color, or the wall picks one.
    const named = Number(entry && entry.panelColor);
    const index =
        Number.isInteger(named) && named >= 1 && named <= PANEL_COLORS
            ? named
            : Math.floor(random() * PANEL_COLORS) + 1;

    figure.classList.add('is-panel');
    figure.style.setProperty('--panel', `var(--blank-${index})`);
    if (entry && entry.name) figure.setAttribute('aria-label', entry.name);

    return figure;
}

// Returns the rows, or null when the API did not answer. An empty array and
// a dead API mean different things, so they must not look alike.
// A shuffled copy of the rows, by Fisher-Yates. Each order is equally likely,
// so a database larger than the wall shows a different set on each load.
export function shuffleEntries(entries, random) {
    const order = [...entries];

    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }

    return order;
}

// Moves up to `count` rows with a picture to the front, so the tiles that
// touch the card show photos rather than code or color. The other rows keep
// their order behind them.
function imagesFirst(entries, count) {
    const lead = [];
    const rest = [];

    for (const entry of entries) {
        if (lead.length < count && tileKind(entry) === 'image') lead.push(entry);
        else rest.push(entry);
    }

    return [...lead, ...rest];
}

async function loadEntries() {
    try {
        const entries = await api.rows();
        return Array.isArray(entries) ? entries.filter(Boolean) : null;
    } catch {
        return null;
    }
}

// Draws the wall into `container`, around `card`.
//
//   onSelect  what a click on a tile does. It takes the row of that tile.
//             Without it the wall is a picture, and a click does nothing.
//   count     how many tiles to draw, inside TILE_RANGE. The rows of the
//             database come first, and empty panels make up the rest.
//   entries   rows the caller already holds, so a redraw asks the API for
//             nothing. Leave it out and the wall loads them itself. A null
//             means the API did not answer.
//   shuffle   the random source that orders the rows the wall loads itself,
//             so each page load shows a new mix. Rows the caller hands over
//             keep their order, so a redraw keeps the same pictures. A null
//             keeps the database order.
//   seed      fixes the layout, so the tile shapes stay the same on every
//             visit. Only the pictures in them change.
export async function renderMosaic({
    container,
    card,
    onSelect = null,
    count = TILE_RANGE.start,
    entries,
    shuffle = Math.random,
    seed = 20260102,
}) {
    // TILE_RANGE is the contract of the slider, and js/home.js holds it there.
    // This guard only stops an absurd count from laying out forever.
    const asked = Number(count);
    const wanted = Math.max(
        0,
        Math.min(TILE_RANGE.max, Math.round(Number.isFinite(asked) ? asked : TILE_RANGE.start))
    );

    const random = mulberry32(seed);
    // offsetWidth and offsetHeight are layout values, so the zoom of the plane
    // never reaches them. getBoundingClientRect would answer with the scaled
    // size, and the card would take more cells on every redraw.
    const span = cardSpan({ w: card.offsetWidth, h: card.offsetHeight });

    let cols = Math.ceil((window.innerWidth * FIELD_SCALE_X) / CELL);
    let rows = Math.ceil((window.innerHeight * FIELD_SCALE_Y) / CELL);

    // A big count needs more cells than the screen gives. Grow both sides by
    // one factor, so the field keeps the shape of the screen.
    const needed = wanted * CELLS_PER_TILE + span.cols * span.rows;
    if (cols * rows < needed) {
        const grow = Math.sqrt(needed / (cols * rows));
        cols = Math.ceil(cols * grow);
        rows = Math.ceil(rows * grow);
    }

    // Match the parity of the card span, so the card lands dead center.
    if ((cols - span.cols) % 2 !== 0) cols += 1;
    if ((rows - span.rows) % 2 !== 0) rows += 1;

    const grid = createGrid(cols, rows);
    const cardRect = placeCard(grid, span);

    // One tile per row in the database. No image repeats.
    let loaded = entries;
    if (loaded === undefined) {
        loaded = await loadEntries();
        if (loaded && shuffle) loaded = shuffleEntries(loaded, shuffle);
    }

    // A null means the API did not answer, so the real count is unknown and
    // the wall shows panels alone.
    //
    // The first tiles seat nearest the card, so the ring around it takes
    // pictures. A tile averages about two cells along the card edge, so the
    // ring holds about one tile for each cell of card width and height.
    const ring = span.cols + span.rows + 2;
    const pieces = loaded === null ? [] : imagesFirst(loaded, ring).slice(0, wanted);

    // A wall wider than the database fills the rest with empty panels. They
    // come last, so they take the cells furthest from the card.
    const fillers = Array.from({ length: Math.max(0, wanted - pieces.length) }, () => ({}));
    const shown = [...pieces, ...fillers];

    const kinds = shown.map(entry => shapeKind(entry, random));

    const tiles = layOutTiles(grid, random, kinds);

    // Fade against the filled area, not the whole grid.
    const maxDistance = tiles.reduce((far, tile) => Math.max(far, tile.distance), 1);

    const fragment = document.createDocumentFragment();
    const covers = [];

    tiles.forEach((tile, index) => {
        const options = { near: onFirstScreen(tile), covers, onSelect };
        fragment.appendChild(buildTile(tile, shown[index] ?? null, maxDistance, random, options));
    });

    container.replaceChildren(fragment);

    card.style.setProperty('--x', `${cardRect.x}px`);
    card.style.setProperty('--y', `${cardRect.y}px`);
    card.style.setProperty('--w', `${cardRect.w}px`);
    card.style.setProperty('--h', `${cardRect.h}px`);

    return {
        // The rows the wall read, so a caller can hand them back on a redraw
        // instead of asking the API again. A null means no answer.
        entries: loaded,
        // The picture elements the first screen shows. js/home.js hands these
        // to the loading cover, which waits for them and nothing else.
        covers,
        tiles: tiles.length,
        images: shown.filter(entry => tileKind(entry) === 'image').length,
        code: shown.filter(entry => tileKind(entry) === 'code').length,
        panels: shown.filter(entry => tileKind(entry) === 'panel').length,
        card: cardRect,
    };
}
