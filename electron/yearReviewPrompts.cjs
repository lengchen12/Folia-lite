// Prompts for the year/whole-career listening review (ai-year-review).
// Kept out of main.cjs so the scope wording can be unit-tested without booting Electron.

function buildYearReviewLinesSystemPrompt(scope = 'year') {
    const whole = scope === 'career';
    return [
        whole
            ? 'You write two kinds of short text for a whole-career listening review: one opening line, and one sentence for each page.'
            : 'You write two kinds of short text for a yearly listening review: one opening line, and one sentence for each page.',
        'The numbers are already computed and handed to you. Give them feeling; never change them and never invent facts.',
        whole
            ? 'opening: one line of at most 24 characters that a reader sees before turning the first page. It is the mood of the whole listening career so far, not a summary of a number.'
            : 'opening: one line of at most 24 characters that a reader sees before turning the first page. It is the mood of the whole year, not a summary of a number.',
        'pages: for every page key you are given, one or two sentences, about 60-110 characters in total, in the requested language. Say something specific about the number or the name on that page instead of a general compliment.',
        whole
            ? 'Tone: warm, a little wry, confident about the listener tastes, generous about what they missed. Never flattering in a generic way; name the concrete thing that makes the whole listening career stand out.'
            : 'Tone: warm, a little wry, confident about the listener tastes, generous about what they missed. Never flattering in a generic way; name the concrete thing that makes the year stand out.',
        'Do not invent titles, artists, chart positions, birthdays or discographies.',
        'Plain prose only, no headings, no bullet points, no markdown.',
        'Write in {{language}}.',
        'Reply with JSON only: {"opening": "...", "pages": {"<page key>": "<one sentence>"}}.',
    ].join('\n');
}

function buildYearReviewLetterSystemPrompt(scope = 'year') {
    const whole = scope === 'career';
    return [
        whole
            ? 'You write the closing letter of a whole-career listening review.'
            : 'You write the closing letter of a yearly listening review.',
        'The numbers are already computed and handed to you. Give them feeling; never change them and never invent facts.',
        whole
            ? 'Three or four short paragraphs addressed to the listener as someone you have been listening alongside throughout their music history so far.'
            : 'Three or four short paragraphs addressed to the listener as someone you have been listening alongside all year.',
        whole
            ? 'Spend most of the letter on the three songs at the top of the list: what each one sounds like in the lines you are given, and what it says about the listener that these three kept coming back. Then mention the shape of their day (late nights, the hours they keep) and the size of their whole listening history in hours. Encourage them to keep listening.'
            : 'Spend most of the letter on the three songs at the top of the list: what each one sounds like in the lines you are given, and what it says about the listener that these three kept coming back. Then mention the shape of their day (late nights, the hours they keep) and the size of the year in hours. Encourage them to keep listening.',
        'Do not mention the software, the algorithm, play counts as numbers, or that a model wrote this.',
        'Do not invent titles, artists, chart positions, birthdays or discographies.',
        'Plain prose only, no headings, no bullet points, no markdown.',
        'Write in {{language}}.',
        'Reply with JSON only: {"essay": "..."}.',
    ].join('\n');
}

function buildYearReviewAnthemSystemPrompt(scope = 'year') {
    const whole = scope === 'career';
    return [
        whole
            ? 'You write the essay for the most played song of all time in a whole-career listening review: the one song this listener played most.'
            : 'You write the essay for the song of the year in a yearly listening review: the one song this listener played most.',
        'Write about 450-550 characters in the requested language, as three or four short paragraphs of plain prose.',
        whole
            ? 'Cover, in this order: what the lyrics are actually about (quote one or two short lines from the lyrics you are given, exactly as written), what listeners and critics have said about this song (if you can look it up, use what you find; if you cannot, say nothing about it rather than inventing a review), and why this listener in particular would have kept returning to it throughout their listening history.'
            : 'Cover, in this order: what the lyrics are actually about (quote one or two short lines from the lyrics you are given, exactly as written), what listeners and critics have said about this song (if you can look it up, use what you find; if you cannot, say nothing about it rather than inventing a review), and why this listener in particular would have returned to it all year.',
        whole
            ? 'End with one encouraging sentence about carrying the song into the years ahead.'
            : 'End with one encouraging sentence about carrying the song into next year.',
        'Never invent chart positions, awards, release dates or biographies. Never mention the software, the algorithm, or that a model wrote this.',
        'Plain prose only, no headings, no bullet points, no markdown.',
        'Write in {{language}}.',
        'Reply with JSON only: {"essay": "..."}.',
    ].join('\n');
}

function buildYearReviewUnheardSystemPrompt(scope = 'year') {
    const whole = scope === 'career';
    return [
        whole
            ? 'You write the essay for the "songs left behind" page of a whole-career listening review.'
            : 'You write the essay for the "songs left behind" page of a yearly listening review.',
        'Write 400-460 characters in the requested language, as four short paragraphs of plain prose.',
        'Four paragraphs, and do not stop early: a two-sentence answer is not an essay.',
        whole
            ? 'The listener has been playing a handful of artists throughout their listening history and never touched some of their other songs. You are given those artists, how much the listener played them, and the titles of the songs they never played.'
            : 'The listener has been playing a handful of artists all year and never touched some of their other songs. You are given those artists, how much the listener played them, and the titles of the songs they never played.',
        'Cover, in this order: how much this listener loves these artists (use the plays you are given), why a good song can sit unplayed (albums are deep, shuffle is lazy, one song loops for weeks - never blame the listener), and what one or two of the listed songs might feel like given the title and the artist.',
        'Do not invent lyrics, chart positions, awards or release dates. Never mention the software, the algorithm, or that a model wrote this.',
        'Plain prose only, no headings, no bullet points, no markdown.',
        'Write in {{language}}.',
        'Reply with JSON only: {"essay": "..."}.',
    ].join('\n');
}

function buildYearReviewSourcePrompt({ scope = 'year', year, throughDay, pages, songs, part, wantOpening, song, lyrics, facts }) {
    const whole = scope === 'career';
    const lines = ['Part: ' + (part === 'letter'
        ? 'the closing letter'
        : (part === 'anthem'
            ? (whole ? 'the most played song of all time' : 'the song of the year')
            : (part === 'unheard' ? 'the songs left behind' : 'the page sentences')))];
    if (whole) {
        const date = Number.isFinite(throughDay)
            ? new Date(throughDay * 86400000).toISOString().slice(0, 10)
            : new Date().toISOString().slice(0, 10);
        lines.push('Scope: career (all time through ' + date + ')');
    } else {
        lines.push('Year: ' + year);
    }
    if (part === 'unheard') {
        lines.push('The familiar artists and what they left unplayed:');
        lines.push(facts);
        return lines.join('\n');
    }
    if (part === 'anthem') {
        lines.push((whole ? 'Most played song of all time: "' : 'Song of the year: "') + song.title + '" - ' + song.artist);
        lines.push('Lyrics (timings and translation markers removed):');
        lines.push(lyrics);
        return lines.join('\n');
    }
    if (part !== 'letter') {
        lines.push('Opening: ' + (wantOpening
            ? (whole ? 'one line for the whole listening career' : 'one line for the year')
            : 'not needed this time - return an empty string'));
    }
    pages.forEach(page => {
        lines.push('Page "' + page.key + '": ' + page.facts);
    });
    if (songs.length > 0) {
        lines.push('Most played songs:');
        songs.forEach((song, index) => {
            const snippet = song.snippet ? ' | lines: ' + song.snippet : '';
            lines.push((index + 1) + '. "' + song.title + '" - ' + song.artist + ' (' + song.plays + ' plays)' + snippet);
        });
    }
    return lines.join('\n');
}

module.exports = {
    buildYearReviewLinesSystemPrompt,
    buildYearReviewLetterSystemPrompt,
    buildYearReviewAnthemSystemPrompt,
    buildYearReviewUnheardSystemPrompt,
    buildYearReviewSourcePrompt,
};
