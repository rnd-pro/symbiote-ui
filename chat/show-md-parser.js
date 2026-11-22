const STEP_HEADING_RE = /^##\s+\[([^\]]+)\]\s+(.+)$/;
const DIRECTIVE_RE = /^@([a-z-]+)\s*(.*)$/;
const TITLE_RE = /^#\s+(.+)$/;
const META_RE = /^([a-zA-Z0-9_-]+):\s*(.+)$/;

/**
 * @param {string} headerSpec
 * @returns {{ id: string, mode: string, page: number | null }}
 */
function parseStepHeader(headerSpec) {
  let parts = headerSpec.split('|').map((part) => part.trim()).filter(Boolean);
  let id = parts[0] || 'step';
  let mode = 'read';
  let page = null;

  for (let part of parts.slice(1)) {
    let [key, value] = part.split('=').map((token) => token.trim());
    if (key === 'mode' && value) mode = value;
    if (key === 'page' && value) {
      let parsedPage = Number(value);
      if (Number.isFinite(parsedPage) && parsedPage > 0) page = parsedPage;
    }
  }
  return { id, mode, page };
}

/**
 * @param {string} rest
 * @returns {Record<string, any>}
 */
function parseSlotDirective(rest) {
  let [namePart, ...valueParts] = rest.split('|').map((item) => item.trim());
  let name = namePart || 'slot';
  let synonymMap = {};
  for (let chunk of valueParts) {
    let eqIdx = chunk.indexOf('=');
    if (eqIdx <= 0) continue;
    let key = chunk.slice(0, eqIdx).trim();
    let aliases = chunk
      .slice(eqIdx + 1)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (key && aliases.length) synonymMap[key] = aliases;
  }
  return { type: 'slot', name, values: synonymMap };
}

/**
 * @param {string} rawTarget
 * @returns {string | Record<string, string>}
 */
function parseTargetSpec(rawTarget) {
  let text = String(rawTarget || '').trim();
  if (!text) return '';
  let quoteMatch = /^(?:quote|exact):"([^"]+)"(?:\s+in:"([^"]+)")?$/.exec(text);
  if (quoteMatch) {
    return quoteMatch[2]
      ? { exact: quoteMatch[1], section: quoteMatch[2] }
      : { exact: quoteMatch[1] };
  }
  let rangeMatch = /^from:"([^"]+)"\s+to:"([^"]+)"(?:\s+in:"([^"]+)")?$/.exec(text);
  if (rangeMatch) {
    return {
      from: rangeMatch[1],
      to: rangeMatch[2],
      ...(rangeMatch[3] ? { section: rangeMatch[3] } : {}),
    };
  }
  let initialsMatch = /^initials:([^\s]+)(?:\s+in:"([^"]+)")?$/.exec(text);
  if (initialsMatch) {
    return {
      initials: initialsMatch[1],
      ...(initialsMatch[2] ? { section: initialsMatch[2] } : {}),
    };
  }
  return text;
}

/**
 * @param {string} name
 * @param {string} rest
 * @returns {Record<string, any>}
 */
function parseDirective(name, rest) {
  let trimmed = String(rest || '').trim();
  if (name === 'marker') {
    let firstSpace = trimmed.indexOf(' ');
    let shape = firstSpace >= 0 ? trimmed.slice(0, firstSpace).trim() : trimmed || 'underline';
    let afterShape = firstSpace >= 0 ? trimmed.slice(firstSpace + 1).trim() : '';
    if (afterShape.startsWith('quote:') || afterShape.startsWith('exact:') || afterShape.startsWith('from:')) {
      return { type: 'marker', shape, target: parseTargetSpec(afterShape), label: '' };
    }
    let tokens = afterShape.split(/\s+/).filter(Boolean);
    return {
      type: 'marker',
      shape,
      target: tokens[0] || '',
      label: tokens.slice(1).join(' '),
    };
  }
  if (name === 'focus' || name === 'select' || name === 'click' || name === 'scroll') {
    if (
      trimmed.startsWith('quote:')
      || trimmed.startsWith('exact:')
      || trimmed.startsWith('from:')
      || trimmed.startsWith('initials:')
    ) {
      return { type: name, target: parseTargetSpec(trimmed), quote: '' };
    }
    let tokens = trimmed.split(/\s+/).filter(Boolean);
    return { type: name, target: tokens[0] || '', quote: tokens.slice(1).join(' ') };
  }
  if (name === 'action') {
    let tokens = trimmed.split(/\s+/).filter(Boolean);
    return { type: 'action', action: tokens[0] || '', value: tokens.slice(1).join(' ') };
  }
  if (name === 'stroke') {
    let [sourcePart, ...restParts] = trimmed.split(/\s+/).filter(Boolean);
    return {
      type: 'stroke',
      asset: sourcePart?.startsWith('asset:') ? sourcePart.slice(6) : sourcePart || '',
      target: restParts[0] || '',
    };
  }
  if (name === 'option') {
    let [idPart, ...restParts] = rest.split('|').map((item) => item.trim());
    let correct = idPart.startsWith('*');
    let id = correct ? idPart.slice(1).trim() : idPart;
    let label = restParts[0] || id;
    let feedback = restParts[1] || '';
    return { type: 'option', id, label, correct, feedback };
  }
  if (name === 'slot') {
    return parseSlotDirective(trimmed);
  }
  return { type: name, value: trimmed };
}

/**
 * @param {string} markdown
 * @returns {{ title: string, meta: Record<string, string>, steps: Array<Record<string, any>> }}
 */
export function parseShowMd(markdown) {
  let lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  let title = '';
  /** @type {Record<string, string>} */
  let meta = {};
  /** @type {Array<Record<string, any>>} */
  let steps = [];
  let current = null;
  let inFrontmatter = false;

  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    let trimmed = line.trim();

    if (index === 0 && trimmed === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === '---') {
        inFrontmatter = false;
        continue;
      }
      let metaMatch = META_RE.exec(trimmed);
      if (metaMatch) meta[metaMatch[1]] = metaMatch[2].trim();
      continue;
    }

    let titleMatch = !current && TITLE_RE.exec(trimmed);
    if (titleMatch) {
      title = titleMatch[1].trim();
      continue;
    }

    let stepMatch = STEP_HEADING_RE.exec(trimmed);
    if (stepMatch) {
      let parsed = parseStepHeader(stepMatch[1]);
      current = {
        id: parsed.id,
        mode: parsed.mode,
        page: parsed.page,
        title: stepMatch[2].trim(),
        cues: [],
        paragraphs: [],
        options: [],
        slots: {},
        question: '',
        hint: '',
        success: '',
        audioUrl: '',
        alignUrl: '',
        expectedIntent: '',
      };
      steps.push(current);
      continue;
    }

    if (!current || !trimmed) continue;

    let directiveMatch = DIRECTIVE_RE.exec(trimmed);
    if (directiveMatch) {
      let directive = parseDirective(directiveMatch[1], directiveMatch[2]);
      if (directive.type === 'question') {
        current.question = directive.value;
      } else if (directive.type === 'hint') {
        current.hint = directive.value;
      } else if (directive.type === 'success') {
        current.success = directive.value;
      } else if (directive.type === 'audio') {
        current.audioUrl = directive.value;
      } else if (directive.type === 'align') {
        current.alignUrl = directive.value;
      } else if (directive.type === 'intent') {
        current.expectedIntent = directive.value;
      } else if (directive.type === 'page') {
        let parsedPage = Number(directive.value);
        if (Number.isFinite(parsedPage) && parsedPage > 0) current.page = parsedPage;
      } else if (directive.type === 'slot') {
        current.slots[directive.name] = directive.values;
      } else if (directive.type === 'option') {
        current.options.push(directive);
      } else {
        current.cues.push(directive);
      }
      continue;
    }

    current.paragraphs.push(trimmed);
  }

  for (let step of steps) {
    step.speech = step.paragraphs.join(' ');
  }

  return Object.freeze({ title, meta, steps });
}

/**
 * @param {Record<string, any>} graph
 * @returns {{ valid: boolean, errors: Array<string>, nodeIds: Array<string> }}
 */
export function validateCourseGraph(graph) {
  let errors = [];
  if (!graph || typeof graph !== 'object') {
    return { valid: false, errors: ['Course graph must be an object'], nodeIds: [] };
  }
  if (!graph.courseId || typeof graph.courseId !== 'string') {
    errors.push('Missing string courseId');
  }
  let modules = Array.isArray(graph.modules) ? graph.modules : [];
  if (!modules.length) errors.push('Course graph requires at least one module');

  let seen = new Set();
  let nodeIds = [];

  for (let mod of modules) {
    if (!mod?.id) {
      errors.push('Module missing stable id');
      continue;
    }
    let lessons = Array.isArray(mod.lessons) ? mod.lessons : [];
    for (let lessonNode of lessons) {
      if (!lessonNode?.id) {
        errors.push(`Lesson in module "${mod.id}" missing id`);
        continue;
      }
      if (seen.has(lessonNode.id)) {
        errors.push(`Duplicate lesson id "${lessonNode.id}"`);
      }
      seen.add(lessonNode.id);
      nodeIds.push(lessonNode.id);
      if (!lessonNode.src) {
        errors.push(`Lesson "${lessonNode.id}" missing Markdown src`);
      }
    }
  }

  for (let mod of modules) {
    for (let lessonNode of mod.lessons || []) {
      for (let reqId of lessonNode.requires || []) {
        if (!seen.has(reqId)) {
          errors.push(`Lesson "${lessonNode.id}" references unknown prerequisite "${reqId}"`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    nodeIds,
  };
}

/**
 * @param {Record<string, any>} rawGraph
 * @returns {Record<string, any>}
 */
export function parseCourseGraph(rawGraph) {
  let check = validateCourseGraph(rawGraph);
  if (!check.valid) {
    throw new Error(`Invalid course graph: ${check.errors.join('; ')}`);
  }
  return Object.freeze({
    courseId: rawGraph.courseId,
    title: rawGraph.title || rawGraph.courseId,
    grade: rawGraph.grade || '',
    subject: rawGraph.subject || '',
    modules: Object.freeze(rawGraph.modules.map((mod) => ({
      ...mod,
      lessons: Object.freeze([...mod.lessons]),
    }))),
  });
}

export default parseShowMd;
