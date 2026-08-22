import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeContentGaps } from './contentGapAnalysis.js';

const PROJECT = { id: 'test-project' };

// Same empty shape researchCompetitors() itself returns on failure (see
// competitorResearch.js's emptyResult()) — used to simulate that stage's own
// "never throws, degrades instead" contract from inside these tests.
function serpEmpty(keyword, errors) {
  return { keyword, topOrganic: [], peopleAlsoAsk: [], featuredSnippet: null, rawResultCount: 0, errors: errors || [] };
}

test('successful gap analysis — finds an uncovered topic and subtopic, filters a covered one', async () => {
  const siteProfile = { existingPages: [{ path: '/services', title: 'CNC Machining Services' }], errors: [] };
  const existingEntries = [{ keyword: 'cnc machining', topic: 'CNC Machining Services' }];

  const calls = [];
  const researchCompetitorsImpl = async (keyword) => {
    calls.push(keyword);
    if (keyword === 'cnc machining') {
      return {
        keyword,
        topOrganic: [{ position: 2, title: 'CNC Machining Cost Guide', link: 'https://a.example', snippet: 'pricing info' }],
        peopleAlsoAsk: [{ question: 'How much does CNC machining cost?', snippet: 'depends on volume' }],
        featuredSnippet: null,
        rawResultCount: 1,
        errors: [],
      };
    }
    // The second candidate ("CNC Machining Services") only turns up a result
    // that's an exact restatement of the site's own page title — must be
    // filtered out as already covered, not reported as a gap.
    return {
      keyword,
      topOrganic: [{ position: 1, title: 'CNC Machining Services', link: 'https://b.example', snippet: 'our services' }],
      peopleAlsoAsk: [],
      featuredSnippet: null,
      rawResultCount: 1,
      errors: [],
    };
  };

  const result = await analyzeContentGaps({ project: PROJECT, siteProfile, existingEntries, researchCompetitorsImpl });

  assert.equal(calls.length, 2, 'should research exactly the 2 candidate topics built from existingEntries');
  assert.equal(result.missingTopics.length, 1);
  assert.equal(result.missingTopics[0].topic, 'CNC Machining Cost Guide');
  assert.equal(result.missingTopics[0].priority, 'high'); // position 2 <= 3
  assert.equal(result.missingSubtopics.length, 1);
  assert.equal(result.missingSubtopics[0].topic, 'How much does CNC machining cost?');
  assert.equal(result.missingSubtopics[0].priority, 'medium'); // PAA, no position boost
  assert.ok(result.keywordOpportunities.length >= 2);
  assert.equal(result.keywordOpportunities[0].priority, 'high'); // sorted priority-descending
  assert.ok(result.competitorCoveredNotOnSite.some((f) => f.topic === 'CNC Machining Cost Guide'));
  assert.deepEqual(result.errors, []);
});

test('empty site/content — no candidates means no SerpAPI calls and a clean empty result', async () => {
  const siteProfile = { existingPages: [], errors: [] };
  const existingEntries = [];

  let calls = 0;
  const researchCompetitorsImpl = async () => {
    calls++;
    return serpEmpty('should-not-be-called');
  };

  const result = await analyzeContentGaps({ project: PROJECT, siteProfile, existingEntries, researchCompetitorsImpl });

  assert.equal(calls, 0, 'must never call researchCompetitors when there are no candidate topics');
  assert.deepEqual(result.candidateTopics, []);
  assert.deepEqual(result.contentGaps, []);
  assert.deepEqual(result.missingTopics, []);
  assert.deepEqual(result.missingSubtopics, []);
  assert.deepEqual(result.keywordOpportunities, []);
  assert.ok(result.errors.some((e) => e.includes('No candidate topics available')));
});

test('duplicate existing topics — a competitor result matching the site verbatim is not reported as a gap', async () => {
  const siteProfile = { existingPages: [{ path: '/services', title: 'CNC Machining Services' }], errors: [] };
  const existingEntries = [{ keyword: 'cnc machining services' }];

  const researchCompetitorsImpl = async (keyword) => ({
    keyword,
    topOrganic: [{ position: 1, title: 'CNC Machining Services', link: 'https://dup.example', snippet: 'exact restatement' }],
    peopleAlsoAsk: [],
    featuredSnippet: null,
    rawResultCount: 1,
    errors: [],
  });

  const result = await analyzeContentGaps({ project: PROJECT, siteProfile, existingEntries, researchCompetitorsImpl });

  assert.equal(result.missingTopics.length, 0);
  assert.equal(result.competitorCoveredNotOnSite.length, 0);
  assert.equal(result.contentGaps.length, 0);
});

test('competitor-only opportunities — a topic no site content resembles is surfaced with evidence', async () => {
  const siteProfile = { existingPages: [], errors: [] };
  const existingEntries = [{ keyword: 'aerospace manufacturing' }];

  const researchCompetitorsImpl = async (keyword) => ({
    keyword,
    topOrganic: [
      { position: 1, title: 'Best CNC Machining Services for Aerospace', link: 'https://c.example', snippet: 'top providers' },
    ],
    peopleAlsoAsk: [],
    featuredSnippet: { type: 'organic_result', title: 'Best CNC Machining Services for Aerospace', answer: 'summary', link: 'https://c.example' },
    rawResultCount: 1,
    errors: [],
  });

  const result = await analyzeContentGaps({ project: PROJECT, siteProfile, existingEntries, researchCompetitorsImpl });

  assert.equal(result.missingTopics.length, 1);
  const finding = result.missingTopics[0];
  assert.equal(finding.topic, 'Best CNC Machining Services for Aerospace');
  assert.equal(finding.priority, 'high'); // featured-snippet-backed
  assert.equal(finding.relatedCandidateKeywords[0], 'aerospace manufacturing');
  assert.ok(finding.evidence.length >= 1);
  assert.ok(result.keywordOpportunities.some((k) => k.topic === finding.topic));
});

test('malformed/failed research — one candidate throws, another degrades — analysis still completes', async () => {
  const siteProfile = { existingPages: [], errors: [] };
  const existingEntries = [{ keyword: 'topic-one' }, { keyword: 'topic-two' }];

  const researchCompetitorsImpl = async (keyword) => {
    if (keyword === 'topic-one') throw new Error('boom');
    return serpEmpty(keyword, ['SerpAPI error: bad key']);
  };

  const result = await analyzeContentGaps({ project: PROJECT, siteProfile, existingEntries, researchCompetitorsImpl });

  assert.equal(result.sourceMeta.queriesRun, 2);
  assert.equal(result.sourceMeta.competitorErrors.length, 2);
  assert.ok(result.errors.some((e) => e.includes('topic-one') && e.includes('boom')));
  assert.ok(result.errors.some((e) => e.includes('topic-two') && e.includes('bad key')));
  assert.deepEqual(result.missingTopics, []);
  assert.deepEqual(result.missingSubtopics, []);
});

test('graceful fallback — a degraded site profile never throws and is recorded in sourceMeta', async () => {
  const siteProfile = { existingPages: [], errors: ['Failed to fetch the repo tree from GitHub'] };
  const existingEntries = [{ keyword: 'industrial automation' }];

  const researchCompetitorsImpl = async (keyword) => serpEmpty(keyword, ['SERPAPI_API_KEY is not set']);

  const result = await analyzeContentGaps({ project: PROJECT, siteProfile, existingEntries, researchCompetitorsImpl });

  assert.equal(result.sourceMeta.siteProfileHadErrors, true);
  assert.ok(result.errors.some((e) => e.includes('Site profile had 1 issue')));
  assert.equal(result.candidateTopics.length, 1);
  assert.deepEqual(result.missingTopics, []);
  assert.deepEqual(result.contentGaps, []);
});
