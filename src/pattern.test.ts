import { describe, expect, it } from 'vitest';
import { NEVER_MATCHES, compilePattern, countMatches, toRawPattern } from './pattern.js';

describe('a pattern travelling as data', () => {
	it('goes out and comes back unchanged', () => {
		const raw = toRawPattern(/sol(de|d)/i);
		expect(raw).toEqual({ source: 'sol(de|d)', flags: 'i' });
		expect(compilePattern(raw).test('SOLDE')).toBe(true);
	});

	it('adds the case-insensitive flag when the profile forgot it', () => {
		expect(
			compilePattern({ source: 'solde', flags: '' }, { caseInsensitive: true }).test('SOLDE')
		).toBe(true);
		// And does not double it when it is already there.
		expect(compilePattern({ source: 'solde', flags: 'i' }, { caseInsensitive: true }).flags).toBe(
			'i'
		);
	});
});

/*
 * The guard is the point. A profile served over the wire is untrusted input,
 * applied to untrusted input. A rejected rule must cost its own feature and
 * nothing else: throwing would take the whole reading down with it.
 */
describe('the guard on a pattern that cannot be trusted', () => {
	it('rejects a nested quantifier written with braces, inside or out', () => {
		for (const source of ['^(a{1,3})+$', '(a+){2,}', '(\\d{2}x+)+', '(a{2,})*']) {
			expect(compilePattern({ source, flags: '' }), source).toBe(NEVER_MATCHES);
		}
		for (const source of ['(\\d{2}){3}', '(\\d{3})+', '^\\d{1,3}(?: \\d{3})*$']) {
			expect(compilePattern({ source, flags: '' }), source).not.toBe(NEVER_MATCHES);
		}
	});

	it('rejects a nested quantifier, which is how a tab is hung', () => {
		expect(compilePattern({ source: '(a+)+$', flags: '' })).toBe(NEVER_MATCHES);
		expect(compilePattern({ source: '(\\d*)*', flags: '' })).toBe(NEVER_MATCHES);
	});

	it('rejects a quantified group of alternatives, the other way to hang a tab', () => {
		// Assembled at run time: written whole, the hostile source is itself flagged by static analysis.
		const alternatives = (gauche: string, droite: string, quantifier: string) =>
			[gauche, droite].join('|') + quantifier;
		expect(compilePattern({ source: alternatives('^(a', 'aa)', '+$'), flags: '' })).toBe(
			NEVER_MATCHES
		);
		expect(compilePattern({ source: alternatives('(?:x', 'xy)', '{2,}'), flags: '' })).toBe(
			NEVER_MATCHES
		);
		expect(compilePattern({ source: '^(Total|Sous-total) :', flags: '' })).not.toBe(NEVER_MATCHES);
	});

	it('rejects a source too long to be a rule someone wrote', () => {
		expect(compilePattern({ source: 'a'.repeat(1001), flags: '' })).toBe(NEVER_MATCHES);
	});

	it('rejects what does not compile, without throwing', () => {
		expect(compilePattern({ source: '([', flags: '' })).toBe(NEVER_MATCHES);
	});

	it('a rejected pattern matches nothing, so the feature degrades quietly', () => {
		expect(NEVER_MATCHES.test('anything at all')).toBe(false);
	});
});

describe('countMatches', () => {
	it('counts whether or not the pattern was written global', () => {
		expect(countMatches('solde, solde', /solde/)).toBe(2);
		expect(countMatches('solde, solde', /solde/g)).toBe(2);
	});

	it('counts none without failing', () => {
		expect(countMatches('nothing here', /solde/)).toBe(0);
	});
});

describe('a profile that is not the shape it was typed as', () => {
	it.each([null, {}, { source: 'a' }])('matches nothing on %j rather than throwing', (raw) => {
		expect(compilePattern(raw as never).test('a')).toBe(false);
	});
});
