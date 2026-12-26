/**
 * Question and option order for CBT tests.
 * Shared by the pupil test page and the teacher review, so both show the same numbering.
 * Changing anything here changes the order of past attempts in the teacher review.
 */

'use strict';

function seededRandomGenerator(seedStr) {
    let h = 1779033703 ^ seedStr.length;
    for (let i = 0; i < seedStr.length; i++) {
        h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    return function() {
        h = Math.imul(h ^ (h >>> 16), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    };
}

function seededShuffle(array, seedStr) {
    const rand = seededRandomGenerator(seedStr);
    const arr  = array.slice();
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// Shuffles questions but keeps every passage group together and in its written order.
// Groups and stand-alone questions are shuffled as units. With no passages this gives the
// exact same order as a plain seeded shuffle, so attempts in progress keep their order.
function groupedSeededShuffle(list, seedStr) {
    const units = [];
    const byId  = {};
    list.forEach(q => {
        const id = q && q.passageId;
        if (!id) { units.push([q]); return; }
        if (!byId[id]) { byId[id] = []; units.push(byId[id]); }
        byId[id].push(q);
    });
    return seededShuffle(units, seedStr).reduce((a, u) => a.concat(u), []);
}

// Objective questions first (Section A), then theory questions (Section B). Order inside each is kept.
function cbtSectionOrder(list) {
    return list.filter(q => q.type !== 'theory').concat(list.filter(q => q.type === 'theory'));
}

function shuffleQuestionOptions(q, seedStr) {
    if (q.type === 'theory') return q;
    const letters = ['A', 'B', 'C', 'D'];
    const keys    = ['optionA', 'optionB', 'optionC', 'optionD'];

    const pairs = keys
        .map((key, i) => ({ letter: letters[i], text: q[key] }))
        .filter(p => p.text !== null && p.text !== undefined && p.text !== '');

    const shuffledPairs = seededShuffle(pairs, seedStr);

    const newQ = { ...q };
    letters.forEach((letter, i) => {
        newQ['option' + letter] = shuffledPairs[i] ? shuffledPairs[i].text : null;
    });

    // Remember which original letter each shown letter came from. The server marks
    // the exam using the original letters, so answers are translated back on submit.
    newQ._map = {};
    letters.forEach((letter, i) => {
        if (shuffledPairs[i]) newQ._map[letter] = shuffledPairs[i].letter;
    });

    return newQ;
}
