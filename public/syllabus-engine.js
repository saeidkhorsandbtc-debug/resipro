(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ResiProSyllabus = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SYLLABUS_ASSET_URL = '/assets/syllabus/syllabus_cycle54.json';
  const CONCEPT_ID_REGEX = /^[A-Z]+-[A-Z]+-\d{3}$/;
  const REVIEW_CONFIDENCE_THRESHOLD = 0.85;

  const VALID_REVIEW_STATUSES = ['verified', 'pending_review', 'unmapped'];

  const WEIGHT_HINT_FALLBACK_SCORES = {
    high: 3.0,
    medium: 1.5,
    low: 0.5
  };

  // نگاشت ۱۹ کد درس قفل‌شده در سرفصل دوره ۵۴ به ۱۷ شناسه جدول subjects در پایگاه‌داده
  const SUBJECT_CODE_TO_DB_ID = {
    INT: 'internal',
    CARD: 'internal',
    INF: 'infectious',
    PED: 'pediatrics',
    OBG: 'obgyn',
    SURG: 'surgery',
    NEUR: 'neurology',
    PSYC: 'psychiatry',
    DERM: 'dermatology',
    ORTH: 'orthopedics',
    UROL: 'urology',
    OPHT: 'ophthalmology',
    ENT: 'ent',
    RAD: 'radiology',
    PATH: 'pathology',
    PHAR: 'pharmacology',
    EPID: 'biostats',
    STAT: 'biostats',
    ETH: 'ethics'
  };

  // نگاشت معکوس ۱۷ درس پایگاه‌داده به لیست قفل‌شده subject_codeها جهت مسیریابی کم‌توکن
  const DB_ID_TO_SUBJECT_CODES = {
    internal: ['INT', 'CARD'],
    infectious: ['INF'],
    pediatrics: ['PED'],
    obgyn: ['OBG'],
    surgery: ['SURG'],
    neurology: ['NEUR'],
    psychiatry: ['PSYC'],
    dermatology: ['DERM'],
    orthopedics: ['ORTH'],
    urology: ['UROL'],
    ophthalmology: ['OPHT'],
    ent: ['ENT'],
    radiology: ['RAD'],
    pathology: ['PATH'],
    pharmacology: ['PHAR'],
    biostats: ['EPID', 'STAT'],
    ethics: ['ETH']
  };

  const STOP_WORDS = new Set([
    'در', 'با', 'به', 'از', 'و', 'یا', 'که', 'برای', 'این', 'آن', 'یک', 'بر', 'تا', 'را',
    'بیمار', 'بیماری', 'بیماریهای', 'بیماری‌های', 'سوال', 'کدام', 'است', 'می', 'شود',
    'the', 'of', 'and', 'in', 'with', 'for', 'to', 'a', 'an', 'on', 'by', 'is', 'are', 'or',
    'patient', 'disease', 'disorders', 'approach', 'management', 'diagnosis', 'treatment'
  ]);

  function toAsciiDigits(str) {
    return String(str == null ? '' : str)
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  }

  function normalizeSearchText(str) {
    return toAsciiDigits(str)
      .replace(/\uFEFF/g, '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/إ|أ|آ/g, 'ا')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[\u200c\u200f]/g, ' ')
      .replace(/[^\p{L}\p{N}\s/+-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function tokenizeSearchText(str) {
    const norm = normalizeSearchText(str);
    if (!norm) return [];
    const raw = norm.split(/[\s/+]+/).filter(Boolean);
    const out = [];
    for (const tok of raw) {
      if (tok.length < 2) continue;
      if (STOP_WORDS.has(tok)) continue;
      out.push(tok);
    }
    return out;
  }

  function isValidConceptIdFormat(id) {
    return typeof id === 'string' && CONCEPT_ID_REGEX.test(id.trim());
  }

  function getRoutedSubjectCodes(subjectId, subjectCode) {
    if (subjectCode) {
      const upper = String(subjectCode).trim().toUpperCase();
      if (Object.prototype.hasOwnProperty.call(SUBJECT_CODE_TO_DB_ID, upper)) return [upper];
    }
    if (subjectId) {
      const key = String(subjectId).trim().toLowerCase();
      if (Object.prototype.hasOwnProperty.call(DB_ID_TO_SUBJECT_CODES, key)) return [...DB_ID_TO_SUBJECT_CODES[key]];
      const upper = key.toUpperCase();
      if (Object.prototype.hasOwnProperty.call(SUBJECT_CODE_TO_DB_ID, upper)) return [upper];
    }
    return Object.keys(SUBJECT_CODE_TO_DB_ID);
  }

  function createSyllabusIndex(rawSyllabus) {
    if (!rawSyllabus || !Array.isArray(rawSyllabus.subjects)) {
      throw new Error('ساختار فایل syllabus_cycle54.json نامعتبر است.');
    }

    const conceptMap = new Map();
    const subjectMap = new Map();
    const subjectConceptsMap = new Map();
    const dbSubjectConceptsMap = new Map();
    const aliasIndex = new Map();
    const concepts = [];
    const subjects = [];
    let totalChapters = 0;

    for (const subj of rawSyllabus.subjects) {
      const subjectCode = String(subj.subject_code || '').trim().toUpperCase();
      if (!subjectCode) continue;
      const dbSubjectId = Object.prototype.hasOwnProperty.call(SUBJECT_CODE_TO_DB_ID, subjectCode)
        ? SUBJECT_CODE_TO_DB_ID[subjectCode]
        : subjectCode.toLowerCase();
      const subjChapters = [];
      const subjConceptList = [];

      for (const ch of (subj.chapters || [])) {
        totalChapters += 1;
        const chapterCode = String(ch.chapter_code || '').trim().toUpperCase();
        const chapterConcepts = [];

        for (const c of (ch.concepts || [])) {
          const conceptId = String(c.concept_id || '').trim().toUpperCase();
          if (!CONCEPT_ID_REGEX.test(conceptId)) continue;

          const aliases = Array.isArray(c.aliases)
            ? c.aliases.map((a) => String(a || '').trim()).filter(Boolean)
            : [];
          const weightHint = ['high', 'medium', 'low'].includes(c.exam_weight_hint)
            ? c.exam_weight_hint
            : 'medium';
          const rawCrossLinks = Array.isArray(c.cross_links)
            ? c.cross_links.map((x) => String(x || '').trim().toUpperCase()).filter((x) => CONCEPT_ID_REGEX.test(x))
            : [];

          const normFa = normalizeSearchText(c.title_fa || '');
          const normEn = normalizeSearchText(c.title_en || '');
          const normAliases = aliases.map((a) => ({ raw: a, norm: normalizeSearchText(a) })).filter((a) => a.norm);
          const tokenSet = new Set([
            ...tokenizeSearchText(c.title_fa || ''),
            ...tokenizeSearchText(c.title_en || ''),
            ...normAliases.flatMap((a) => tokenizeSearchText(a.raw))
          ]);

          const entry = {
            concept_id: conceptId,
            title_fa: String(c.title_fa || '').trim(),
            title_en: String(c.title_en || '').trim(),
            aliases,
            exam_weight_hint: weightHint,
            cross_links: rawCrossLinks,
            subject_code: subjectCode,
            subject_fa: String(subj.subject_fa || '').trim(),
            subject_en: String(subj.subject_en || '').trim(),
            official_source: String(subj.official_source || '').trim(),
            dbSubjectId,
            chapter_code: chapterCode,
            chapter_fa: String(ch.title_fa || '').trim(),
            chapter_en: String(ch.title_en || '').trim(),
            _search: {
              normId: conceptId.toLowerCase(),
              normFa,
              normEn,
              normChapterFa: normalizeSearchText(ch.title_fa || ''),
              normSubjectFa: normalizeSearchText(subj.subject_fa || ''),
              normAliases,
              tokenSet
            }
          };

          conceptMap.set(conceptId, entry);
          concepts.push(entry);
          chapterConcepts.push(entry);
          subjConceptList.push(entry);

          // Index exact keys into aliasIndex for O(1) lookup
          const indexKeys = [
            conceptId.toLowerCase(),
            normFa,
            normEn,
            ...normAliases.map((a) => a.norm)
          ].filter(Boolean);

          for (const key of indexKeys) {
            if (!aliasIndex.has(key)) aliasIndex.set(key, new Set());
            aliasIndex.get(key).add(conceptId);
          }
        }

        subjChapters.push({
          chapter_code: chapterCode,
          title_fa: String(ch.title_fa || '').trim(),
          title_en: String(ch.title_en || '').trim(),
          conceptCount: chapterConcepts.length,
          concepts: chapterConcepts
        });
      }

      const subjectEntry = {
        subject_code: subjectCode,
        subject_fa: String(subj.subject_fa || '').trim(),
        subject_en: String(subj.subject_en || '').trim(),
        official_source: String(subj.official_source || '').trim(),
        dbSubjectId,
        chapterCount: subjChapters.length,
        conceptCount: subjConceptList.length,
        chapters: subjChapters
      };

      subjects.push(subjectEntry);
      subjectMap.set(subjectCode, subjectEntry);
      subjectConceptsMap.set(subjectCode, subjConceptList);
      if (!dbSubjectConceptsMap.has(dbSubjectId)) dbSubjectConceptsMap.set(dbSubjectId, []);
      dbSubjectConceptsMap.get(dbSubjectId).push(...subjConceptList);
    }

    // Filter cross_links so only valid existing concept_ids remain
    for (const entry of concepts) {
      entry.cross_links = entry.cross_links.filter((targetId) => targetId !== entry.concept_id && conceptMap.has(targetId));
    }

    return {
      schema_version: String(rawSyllabus.schema_version || '1.0.0'),
      exam_cycle: Number(rawSyllabus.exam_cycle || 54),
      totals: {
        subjects: subjects.length,
        chapters: totalChapters,
        concepts: concepts.length
      },
      subjects,
      concepts,
      conceptMap,
      subjectMap,
      subjectConceptsMap,
      dbSubjectConceptsMap,
      aliasIndex
    };
  }

  function validateConceptIds(rawIds, index) {
    const arr = Array.isArray(rawIds)
      ? rawIds
      : (typeof rawIds === 'string' && rawIds.trim() ? rawIds.split(/[,\s]+/) : []);

    const validIds = [];
    const rejectedIds = [];
    const seen = new Set();

    for (const item of arr) {
      const id = String(item || '').trim().toUpperCase();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (CONCEPT_ID_REGEX.test(id) && index && index.conceptMap && index.conceptMap.has(id)) {
        validIds.push(id);
      } else {
        rejectedIds.push(id);
      }
    }

    return { validIds, rejectedIds };
  }

  function searchSyllabus(index, rawQuery, options) {
    if (!index || !Array.isArray(index.concepts)) return [];
    const opts = options || {};
    const subjectCode = opts.subjectCode ? String(opts.subjectCode).trim().toUpperCase() : '';
    const dbSubjectId = opts.dbSubjectId ? String(opts.dbSubjectId).trim().toLowerCase() : '';
    const weightHint = ['high', 'medium', 'low'].includes(opts.weightHint) ? opts.weightHint : '';
    const limit = Math.max(1, Math.min(500, Number(opts.limit) || 60));

    let pool = index.concepts;
    if (subjectCode && index.subjectConceptsMap.has(subjectCode)) {
      pool = index.subjectConceptsMap.get(subjectCode);
    } else if (dbSubjectId && index.dbSubjectConceptsMap.has(dbSubjectId)) {
      pool = index.dbSubjectConceptsMap.get(dbSubjectId);
    }

    if (weightHint) {
      pool = pool.filter((c) => c.exam_weight_hint === weightHint);
    }

    const qNorm = normalizeSearchText(rawQuery || '');
    const qRawUpper = String(rawQuery || '').trim().toUpperCase();
    if (!qNorm) {
      return pool.slice(0, limit).map((c) => ({ concept: c, score: 1, matchedAlias: null, matchField: null }));
    }

    const qTokens = tokenizeSearchText(qNorm);
    const results = [];

    for (const c of pool) {
      const s = c._search;
      let score = 0;
      let matchedAlias = null;
      let matchField = null;

      if (qRawUpper === c.concept_id) {
        score = 1000;
        matchField = 'concept_id';
      } else if (s.normId.includes(qNorm)) {
        score = 620;
        matchField = 'concept_id';
      }

      if (score < 500) {
        for (const al of s.normAliases) {
          if (al.norm === qNorm) {
            score = Math.max(score, 540);
            matchedAlias = al.raw;
            matchField = 'alias';
            break;
          }
          if (al.norm.startsWith(qNorm) || qNorm.startsWith(al.norm)) {
            if (al.norm.length >= 2) {
              const candScore = al.norm.startsWith(qNorm) ? 310 : 250;
              if (candScore > score) {
                score = candScore;
                matchedAlias = al.raw;
                matchField = 'alias';
              }
            }
          } else if (al.norm.includes(qNorm)) {
            if (190 > score) {
              score = 190;
              matchedAlias = al.raw;
              matchField = 'alias';
            }
          }
        }
      }

      if (s.normFa === qNorm || s.normEn === qNorm) {
        score = Math.max(score, 520);
        matchField = matchField || 'title';
      } else if (s.normFa.includes(qNorm) || s.normEn.includes(qNorm)) {
        score = Math.max(score, 260);
        matchField = matchField || 'title';
      } else if (s.normChapterFa.includes(qNorm) || s.normSubjectFa.includes(qNorm)) {
        score = Math.max(score, 110);
        matchField = matchField || 'chapter';
      }

      if (qTokens.length > 0) {
        let hits = 0;
        for (const qt of qTokens) {
          if (s.tokenSet.has(qt) || s.normFa.includes(qt) || s.normEn.includes(qt)) {
            hits += 1;
          } else {
            const aliasPartial = s.normAliases.find((al) => al.norm.includes(qt));
            if (aliasPartial) {
              hits += 0.85;
              if (!matchedAlias) matchedAlias = aliasPartial.raw;
            }
          }
        }
        if (hits > 0) {
          const coverage = hits / qTokens.length;
          if (coverage >= 0.5) {
            const tokScore = Math.round(90 + coverage * 140);
            if (tokScore > score) {
              score = tokScore;
              matchField = matchField || 'tokens';
            }
          }
        }
      }

      if (score > 0) {
        results.push({ concept: c, score, matchedAlias, matchField });
      }
    }

    results.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const wOrder = { high: 3, medium: 2, low: 1 };
      return (wOrder[b.concept.exam_weight_hint] || 0) - (wOrder[a.concept.exam_weight_hint] || 0);
    });

    return results.slice(0, limit);
  }

  function hasWholePhraseMatch(haystackNorm, phraseNorm) {
    if (!haystackNorm || !phraseNorm) return false;
    if (phraseNorm.length <= 3 && /^[a-z0-9/+ -]+$/.test(phraseNorm)) {
      const escaped = phraseNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|[\\s/+-])${escaped}(?:$|[\\s/+-])`, 'i');
      return re.test(haystackNorm);
    }
    return haystackNorm.includes(phraseNorm);
  }

  function determineReviewStatus(conceptIds, confidence) {
    const ids = Array.isArray(conceptIds) ? conceptIds : [];
    const conf = Number.isFinite(Number(confidence)) ? Number(confidence) : 0;
    if (ids.length === 0) return 'unmapped';
    if (conf >= REVIEW_CONFIDENCE_THRESHOLD) return 'verified';
    return 'pending_review';
  }

  function autoTagRecordClosedSet(index, input) {
    const rec = input || {};
    const routedSubjectCodes = getRoutedSubjectCodes(rec.subjectId, rec.subjectCode);

    // 1. اگر concept_ids صریحاً ارسال شده باشد، فقط شناسه‌های قفل‌شده و معتبر را می‌پذیریم
    if (rec.explicitConceptIds && (Array.isArray(rec.explicitConceptIds) ? rec.explicitConceptIds.length > 0 : String(rec.explicitConceptIds).trim().length > 0)) {
      const { validIds } = validateConceptIds(rec.explicitConceptIds, index);
      if (validIds.length > 0) {
        const conf = Number.isFinite(Number(rec.mappingConfidence))
          ? Math.max(0, Math.min(1, Number(rec.mappingConfidence)))
          : 0.96;
        return {
          concept_ids: validIds.slice(0, 4),
          mapping_confidence: Number(conf.toFixed(3)),
          review_status: determineReviewStatus(validIds, conf),
          candidates: validIds.slice(0, 4).map((id) => ({
            concept_id: id,
            title_fa: index.conceptMap.get(id)?.title_fa || id,
            confidence: Number(conf.toFixed(3)),
            matchedSignals: ['شناسه صریح تاییدشده']
          })),
          routedSubjectCodes
        };
      }
    }

    // 2. استخر قفل‌شده مفاهیم فقط از subject_codeهای مسیریابی‌شده
    const pool = [];
    for (const code of routedSubjectCodes) {
      const list = index.subjectConceptsMap.get(code);
      if (list) pool.push(...list);
    }

    const titleNorm = normalizeSearchText(rec.title || '');
    const subtopicNorm = normalizeSearchText(rec.subtopic || '');
    const stemNorm = normalizeSearchText(rec.stem || '');
    const explanationNorm = normalizeSearchText([
      rec.explanation || '',
      rec.reference || '',
      rec.summary || '',
      rec.trapNote || '',
      Array.isArray(rec.options) ? rec.options.join(' ') : ''
    ].join(' '));

    const headerNorm = `${subtopicNorm} ${titleNorm}`.trim();
    const fullNorm = `${headerNorm} ${stemNorm} ${explanationNorm}`.trim();

    if (!fullNorm || pool.length === 0) {
      return {
        concept_ids: [],
        mapping_confidence: 0,
        review_status: 'unmapped',
        candidates: [],
        routedSubjectCodes
      };
    }

    const fullTokens = new Set(tokenizeSearchText(fullNorm));
    const scored = [];

    for (const c of pool) {
      const s = c._search;
      let rawScore = 0;
      const signals = [];

      // تطبیق دقیق کد concept_id در متن
      if (fullNorm.includes(s.normId)) {
        rawScore += 1.0;
        signals.push(`کد ${c.concept_id}`);
      }

      // تطبیق عنوان فارسی کامل
      if (s.normFa.length >= 4) {
        if (headerNorm && (headerNorm === s.normFa || hasWholePhraseMatch(headerNorm, s.normFa))) {
          rawScore += 0.92;
          signals.push(`عنوان: ${c.title_fa}`);
        } else if (hasWholePhraseMatch(stemNorm, s.normFa)) {
          rawScore += 0.78;
          signals.push(`متن سوال: ${c.title_fa}`);
        } else if (hasWholePhraseMatch(explanationNorm, s.normFa)) {
          rawScore += 0.52;
          signals.push(`پاسخنامه: ${c.title_fa}`);
        }
      }

      // تطبیق کلیدواژه‌های بالینی (aliases)
      let aliasHits = 0;
      for (const al of s.normAliases) {
        if (al.norm.length < 2) continue;
        const specificityBonus = al.norm.length >= 8 ? 0.14 : (al.norm.length >= 5 ? 0.08 : 0);
        if (headerNorm && hasWholePhraseMatch(headerNorm, al.norm)) {
          rawScore += 0.56 + specificityBonus;
          aliasHits += 1;
          signals.push(`مبحث←${al.raw}`);
        } else if (stemNorm && hasWholePhraseMatch(stemNorm, al.norm)) {
          rawScore += 0.44 + specificityBonus;
          aliasHits += 1;
          signals.push(`سوال←${al.raw}`);
        } else if (explanationNorm && hasWholePhraseMatch(explanationNorm, al.norm)) {
          rawScore += 0.28 + specificityBonus * 0.6;
          aliasHits += 1;
          signals.push(`پاسخ←${al.raw}`);
        }
      }

      // همپوشانی توکن‌های کلیدی عنوان فارسی (برای عبارات چندکلمه‌ای)
      const faTokens = tokenizeSearchText(c.title_fa);
      if (faTokens.length >= 2) {
        let hitToks = 0;
        for (const t of faTokens) {
          if (fullTokens.has(t)) hitToks += 1;
        }
        const ratio = hitToks / faTokens.length;
        if (ratio >= 0.6) {
          rawScore += ratio * 0.42;
          if (signals.length < 3) signals.push(`همپوشانی عنوان (${Math.round(ratio * 100)}٪)`);
        }
      }

      if (rawScore > 0.22) {
        // کالیبراسیون اطمینان در بازه 0.30 تا 0.98
        const confidence = Math.min(0.98, Math.max(0.30, Number((1 - Math.exp(-rawScore * 1.35)).toFixed(3))));
        scored.push({
          concept_id: c.concept_id,
          title_fa: c.title_fa,
          subject_code: c.subject_code,
          confidence,
          rawScore,
          aliasHits,
          matchedSignals: signals.slice(0, 4)
        });
      }
    }

    scored.sort((a, b) => {
      if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
      return b.aliasHits - a.aliasHits;
    });

    const topCandidates = scored.slice(0, 5);
    if (topCandidates.length === 0) {
      return {
        concept_ids: [],
        mapping_confidence: 0,
        review_status: 'unmapped',
        candidates: [],
        routedSubjectCodes
      };
    }

    const best = topCandidates[0];
    const selectedIds = [best.concept_id];

    // پشتیبانی چندبه‌چند (حداکثر ۳ مفهوم مرتبط قوی)
    for (let i = 1; i < Math.min(3, topCandidates.length); i++) {
      const cand = topCandidates[i];
      if (cand.confidence >= 0.72 && cand.rawScore >= best.rawScore * 0.65) {
        selectedIds.push(cand.concept_id);
      }
    }

    const mappingConfidence = Number(best.confidence.toFixed(3));
    const reviewStatus = determineReviewStatus(selectedIds, mappingConfidence);

    return {
      concept_ids: selectedIds,
      mapping_confidence: mappingConfidence,
      review_status: reviewStatus,
      candidates: topCandidates,
      routedSubjectCodes
    };
  }

  function extractPersianExamYear(yearStr) {
    const ascii = toAsciiDigits(yearStr || '');
    const matches = ascii.match(/\b(13\d{2}|14\d{2})\b/g);
    if (!matches || matches.length === 0) return null;
    for (const m of matches) {
      const y = parseInt(m, 10);
      if (y >= 1385 && y <= 1415) return y;
    }
    return null;
  }

  function computeConceptPriority(concept, linkedQuestions) {
    const list = Array.isArray(linkedQuestions) ? linkedQuestions : [];
    let recent1401_1405 = 0;
    let mid1396_1400 = 0;
    let old1391_1395 = 0;
    let otherOrAuthored = 0;

    for (const q of list) {
      const yr = typeof q === 'number' ? q : extractPersianExamYear(q?.year ?? q);
      if (yr !== null && yr >= 1401 && yr <= 1405) {
        recent1401_1405 += 1;
      } else if (yr !== null && yr >= 1396 && yr <= 1400) {
        mid1396_1400 += 1;
      } else if (yr !== null && yr >= 1391 && yr <= 1395) {
        old1391_1395 += 1;
      } else {
        otherOrAuthored += 1;
      }
    }

    const rawFormulaScore = Number((recent1401_1405 * 3 + mid1396_1400 * 1.5 + old1391_1395 * 0.5).toFixed(2));
    const weightHint = concept && ['high', 'medium', 'low'].includes(concept.exam_weight_hint)
      ? concept.exam_weight_hint
      : 'medium';

    const usedFallback = rawFormulaScore === 0;
    const score = usedFallback
      ? WEIGHT_HINT_FALLBACK_SCORES[weightHint]
      : rawFormulaScore;

    const priorityTier = score >= 3.0 ? 'high' : (score >= 1.5 ? 'medium' : 'low');

    return {
      score: Number(score.toFixed(2)),
      rawFormulaScore,
      usedFallback,
      weightHint,
      priorityTier,
      counts: {
        recent1401_1405,
        mid1396_1400,
        old1391_1395,
        otherOrAuthored,
        total: list.length
      }
    };
  }

  function buildLockedPromptCatalog(index, subjectId, subjectCode) {
    const codes = getRoutedSubjectCodes(subjectId, subjectCode);
    const items = [];
    for (const code of codes) {
      const list = index.subjectConceptsMap.get(code) || [];
      for (const c of list) {
        items.push({
          concept_id: c.concept_id,
          title_fa: c.title_fa,
          aliases: c.aliases.slice(0, 6)
        });
      }
    }
    return { routedSubjectCodes: codes, items };
  }

  return {
    SYLLABUS_ASSET_URL,
    CONCEPT_ID_REGEX,
    REVIEW_CONFIDENCE_THRESHOLD,
    VALID_REVIEW_STATUSES,
    WEIGHT_HINT_FALLBACK_SCORES,
    SUBJECT_CODE_TO_DB_ID,
    DB_ID_TO_SUBJECT_CODES,
    toAsciiDigits,
    normalizeSearchText,
    tokenizeSearchText,
    isValidConceptIdFormat,
    getRoutedSubjectCodes,
    createSyllabusIndex,
    validateConceptIds,
    searchSyllabus,
    determineReviewStatus,
    autoTagRecordClosedSet,
    extractPersianExamYear,
    computeConceptPriority,
    buildLockedPromptCatalog
  };
});
