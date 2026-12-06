// 노사협의회 설문 분석: 응답을 의견 단위로 나누고, 주제를 붙이고, 인터뷰 후보와 낱말 빈도를 계산합니다.
// 브라우저와 테스트(Node)가 같은 파일을 씁니다. 데이터는 들어 있지 않고 규칙만 있습니다.

/** 설문 문항. 구글 폼 제목의 앞번호로 찾습니다. 폼 문구가 조금 바뀌어도 번호가 같으면 그대로 읽힙니다. */
export const QUESTIONS = [
  {key: 'q1-1', prefix: '1-1', label: '회사에 묻고 싶은 안건', short: '안건'},
  {key: 'q1-2', prefix: '1-2', label: '안건 관련 기타 의견', short: '안건 기타'},
  {key: 'q2-1', prefix: '2-1', label: '제도와 정책', short: '제도'},
  {key: 'q2-2', prefix: '2-2', label: '복리후생', short: '복지'},
  {key: 'q2-3', prefix: '2-3', label: '제도 관련 기타 의견', short: '제도 기타'},
  {key: 'q3-1', prefix: '3-1', label: '고충', short: '고충'},
  {key: 'q5', prefix: '5', label: '노사협의회에 기대하는 역할', short: '협의회에 바라는 점'},
];
const META = {department: '4-1', name: '4-2'};

/** 주제. 지난 분기 정리 문서의 큰 갈래를 따랐습니다. 낱말마다 무게가 있고, 가장 점수가 큰 주제가 대표 주제가 됩니다. */
export const TOPICS = [
  {
    key: 'vision',
    label: '경영과 비전',
    words: [
      ['IPO', 3],
      ['상장', 3],
      ['런웨이', 3],
      ['비전', 3],
      ['로드맵', 2],
      ['비즈니스 모델', 3],
      ['경쟁력', 3],
      ['경쟁사', 3],
      ['글로벌', 2],
      ['시장', 2],
      ['전략', 2],
      ['OKR', 2],
      ['기술평가', 2],
      ['SaaS', 2],
      ['매출', 2],
      ['투자', 2],
      ['기업 공개', 3],
    ],
  },
  {
    key: 'people',
    label: '인사와 조직',
    words: [
      ['승진', 3],
      ['퇴사', 3],
      ['이탈', 3],
      ['이직', 2],
      ['채용', 2],
      ['겸직', 3],
      ['팀장', 2],
      ['조직', 1],
      ['인사', 2],
      ['평가', 1],
      ['리소스', 2],
      ['TF', 2],
      ['영업', 1],
      ['PM', 1],
      ['의사결정', 2],
      ['업무 과다', 2],
      ['업무과다', 2],
    ],
  },
  {
    key: 'work',
    label: '근무 제도',
    words: [
      ['연차', 3],
      ['휴가', 2],
      ['재택', 3],
      ['야근', 3],
      ['주말 근무', 3],
      ['주말근무', 3],
      ['특별휴가', 3],
      ['조기퇴근', 3],
      ['패밀리데이', 3],
      ['포괄임금', 3],
      ['연장근무', 3],
      ['출근', 1],
      ['퇴근', 1],
      ['근무 제도', 2],
    ],
  },
  {
    key: 'food',
    label: '식대와 간식',
    words: [
      ['식대', 3],
      ['점심', 2],
      ['저녁', 2],
      ['간식', 3],
      ['스낵', 3],
      ['견과류', 3],
      ['에너지바', 3],
      ['밥', 2],
      ['전자레인지', 2],
    ],
  },
  {
    key: 'welfare',
    label: '복리후생',
    words: [
      ['건강검진', 3],
      ['복지', 2],
      ['도서', 2],
      ['자격증', 3],
      ['교육', 2],
      ['택시', 3],
      ['통신', 2],
      ['모바일 요금', 3],
      ['요금', 1],
      ['보험', 2],
      ['동호회', 2],
      ['영어', 2],
      ['지원', 1],
    ],
  },
  {
    key: 'office',
    label: '사무 환경',
    words: [
      ['냉장고', 3],
      ['보드마카', 3],
      ['회의실', 2],
      ['구급', 3],
      ['비상약', 3],
      ['물품', 2],
      ['사무실', 2],
      ['컵', 1],
      ['총무', 2],
      [/\d+층/, 2],
    ],
  },
  {
    key: 'council',
    label: '소통과 협의회 운영',
    words: [
      ['노사협의회', 3],
      ['협의회', 2],
      ['근로자위원', 3],
      ['공지', 2],
      ['공유', 1],
      ['소통', 2],
      ['안내', 1],
      ['슬랙', 1],
      ['회의록', 2],
      ['객관', 2],
    ],
  },
];
export const OTHER_TOPIC = {key: 'other', label: '분류 전'};
export const topicLabel = key => (TOPICS.find(t => t.key === key) || OTHER_TOPIC).label;

/** 인터뷰가 필요할 수 있는 신호. 점수가 2 이상이거나 고충 문항이면 후보로 올립니다. 판단은 사람이 합니다. */
const SIGNALS = [
  {
    key: 'experience',
    label: '직접 겪은 일',
    weight: 1,
    test: /저\s?또한|제가|저는|저의|경험|겪|최근에|당했|받았던/,
  },
  {
    key: 'feeling',
    label: '감정이 실린 표현',
    weight: 2,
    test: /사기를|사기가|처음입니다|불이익|실망|답답|힘듭니다|억울|서운|스팸|너프|잠수함|말라가|속이는|오해가 아니/,
  },
  {
    key: 'specific',
    label: '특정 층이나 사람 언급',
    weight: 1,
    test: /\d+층|님께서|님이|팀장님|총무/,
  },
  {
    key: 'repeat',
    label: '이전 답변 후속',
    weight: 1,
    test: /이전 답변|지난 답변|지난번|지난 노사협의회|회의록을|다시 만들|한번 더|없어진|폐지/,
  },
];

const clean = value =>
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
const isFiller = text =>
  text.length < 25 && !/[?？]/.test(text) && topicScores(text).every(s => s.score === 0);

/** 구글 시트의 값 배열(첫 줄이 헤더)을 응답 원본 목록으로 바꿉니다. 타임스탬프는 한국 시간으로 읽습니다. */
export function sheetRowsToRaw(values) {
  const [headers = [], ...rows] = values;
  return rows
    .filter(r => r.some(v => clean(v)))
    .map(row => {
      const record = Object.fromEntries(headers.map((h, i) => [h, row[i] ?? '']));
      const m = String(record.Timestamp || '').match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})$/,
      );
      const pad = n => String(n).padStart(2, '0');
      const submittedAt = m
        ? `${m[3]}-${pad(m[1])}-${pad(m[2])}T${pad(m[4])}:${m[5]}:${m[6]}+09:00`
        : null;
      return {
        id: `${submittedAt}|${record['Email Address'] || ''}`,
        submittedAt,
        email: record['Email Address'] || '',
        values: record,
      };
    });
}

/** 시트 헤더(원문 그대로)와 값으로 된 응답 하나를 정리합니다. */
export function normalizeResponse(raw) {
  const values = raw.values || {};
  const pick = prefix => {
    const header = Object.keys(values).find(
      h => h.trim().startsWith(prefix + '.') || h.trim().startsWith(prefix + ' '),
    );
    return header ? clean(values[header]) : '';
  };
  const answers = {};
  for (const q of QUESTIONS) answers[q.key] = pick(q.prefix);
  return {
    id: String(raw.id),
    submittedAt: raw.submittedAt || null,
    email: clean(raw.email ?? values['Email Address']),
    department: pick(META.department) || '소속 없음',
    name: pick(META.name),
    answers,
  };
}

/** 번호(1. 2.)나 대괄호 제목([야근 및 주말 근무])으로 나뉜 긴 답변을 의견 여러 개로 나눕니다. */
export function splitAnswer(text) {
  const lines = clean(text).split('\n');
  const numbered = /^\s*(\d{1,2})\s*[.)]\s*(.*)$/;
  const bracket = /^\s*\[\s*([^\]]{1,40})\s*\]\s*(.*)$/;
  const hasStructure = lines.filter(l => numbered.test(l) || bracket.test(l)).length >= 2;
  const lead = lines[0]?.match(bracket);
  if (!hasStructure && lead)
    return [{text: [lead[2], ...lines.slice(1)].join('\n').trim(), context: lead[1].trim()}];
  if (!hasStructure) {
    // 번호 없이 "- "로만 나열한 답변은 줄마다 의견 하나로 봅니다.
    const bullets = lines.filter(l => /^\s*[-•*]\s+/.test(l));
    if (bullets.length >= 2 && bullets.length >= lines.filter(l => l.trim()).length / 2) {
      const parts = [];
      for (const line of lines) {
        if (/^\s*[-•*]\s+/.test(line))
          parts.push({text: line.replace(/^\s*[-•*]\s+/, '').trim(), context: ''});
        else if (line.trim() && parts.length) parts[parts.length - 1].text += '\n' + line.trim();
        else if (line.trim()) parts.push({text: line.trim(), context: ''});
      }
      return parts;
    }
    return [{text: clean(text), context: ''}];
  }
  const parts = [];
  let context = '',
    current = null;
  const flush = () => {
    if (current && current.lines.join('').trim()) {
      // "1. 저녁 식대 지원" 다음 줄부터 본문이 오면 첫 줄은 소제목으로 둡니다.
      const body = current.lines.map(l => l.trim()).filter(Boolean);
      const titled = body.length > 1 && body[0].length <= 30 && !/[.?!]$/.test(body[0]);
      parts.push({
        text: (titled ? body.slice(1) : body).join('\n'),
        context: current.context,
        title: titled ? body[0] : '',
      });
    }
    current = null;
  };
  for (const line of lines) {
    const b = line.match(bracket),
      n = line.match(numbered);
    if (b) {
      flush();
      context = b[1].trim();
      if (b[2].trim()) current = {context, lines: [b[2]]};
      continue;
    }
    if (n) {
      flush();
      current = {context, lines: [n[2]]};
      continue;
    }
    if (!current) current = {context, lines: []};
    current.lines.push(line);
  }
  flush();
  return parts.length ? parts : [{text: clean(text), context: ''}];
}

const matches = (text, word) =>
  word instanceof RegExp
    ? (text.match(new RegExp(word.source, 'g')) || []).length
    : text.split(word).length - 1;

export function topicScores(text) {
  return TOPICS.map(topic => ({
    key: topic.key,
    score: topic.words.reduce(
      (sum, [word, weight]) => sum + Math.min(matches(text, word), 3) * weight,
      0,
    ),
  }));
}

export function classify(text) {
  const scores = topicScores(text)
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scores.length) return {topic: OTHER_TOPIC.key, also: []};
  const top = scores[0].score;
  return {
    topic: scores[0].key,
    also: scores
      .slice(1)
      .filter(s => s.score >= Math.max(2, top / 2))
      .map(s => s.key),
  };
}

export function interviewSignals(text, questionKey) {
  const reasons = SIGNALS.filter(s => s.test.test(text)).map(s => ({key: s.key, label: s.label}));
  if (text.length >= 280) reasons.push({key: 'long', label: '긴 서술'});
  if (questionKey === 'q3-1') reasons.unshift({key: 'grievance', label: '고충 문항'});
  return reasons;
}

/** 응답 목록과 저장해 둔 검토 기록으로 의견 목록을 만듭니다. */
export function buildOpinions(responses, reviews = {}) {
  const opinions = [];
  for (const response of responses) {
    for (const q of QUESTIONS) {
      const answer = response.answers[q.key];
      if (!answer) continue;
      splitAnswer(answer).forEach((part, index) => {
        const id = `${response.id}:${q.key}:${index}`;
        const text = part.text;
        const scored = classify(`${part.context} ${part.title || ''} ${text}`);
        const reasons = interviewSignals(text, q.key);
        const review = reviews[id] || {};
        const weight = reasons.reduce(
          (sum, r) => sum + (SIGNALS.find(s => s.key === r.key)?.weight ?? 1),
          0,
        );
        const suggested = reasons.some(r => r.key === 'grievance') || weight >= 2;
        opinions.push({
          id,
          responseId: response.id,
          question: q.key,
          questionLabel: q.label,
          context: part.context,
          title: part.title || '',
          text,
          department: response.department,
          name: response.name,
          email: response.email,
          submittedAt: response.submittedAt,
          suggestedTopic: scored.topic,
          also: scored.also,
          topic: review.topic || scored.topic,
          topicEdited: Boolean(review.topic),
          reasons,
          suggested,
          interview: review.interview || (suggested ? 'candidate' : 'none'),
          note: review.note || '',
          filler: isFiller(text),
        });
      });
    }
  }
  return opinions;
}

// 낱말 구름: 띄어쓰기로 자르고 조사와 어미를 떼어 낸 뒤, 너무 흔한 말은 뺍니다.
const PARTICLES = [
  '으로부터',
  '에서는',
  '에게서',
  '으로는',
  '이라도',
  '이라는',
  '에서도',
  '까지는',
  '에서',
  '에게',
  '으로',
  '이나',
  '이라',
  '처럼',
  '보다',
  '까지',
  '부터',
  '마다',
  '하고',
  '과의',
  '와의',
  '에는',
  '에도',
  '이고',
  '라도',
  '라는',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '의',
  '도',
  '로',
  '와',
  '과',
  '만',
  '나',
  '랑',
];
const VERB_TAIL =
  /(습니다|합니다|됩니다|니다|해요|어요|아요|네요|군요|는데|지만|으면|려고|도록|하는|되는|했던|하던|해서|어서|아서|하여|하며|하게|하기|하지|하신|되신|드립|주셨|주시|겠습|있는|없는|같은|싶은|했으|었으|였으|된|한|할|함|됨|임|음)$/;
const STOP_EXTRA = [
  '다른',
  '가장',
  '이는',
  '이상',
  '사항',
  '상황',
  '어떤',
  '얼마나',
  '전혀',
  '그저',
  '각각',
  '지금',
  '실상',
  '하나',
  '자체',
  '부분은',
  '대규모',
  '그런걸',
  '없습니다',
  '있습니다',
  '같습니다',
  '알고',
  '일수도',
  '수도',
  '해당',
  '적당히',
  '어느',
  '단위',
  '모두가',
  '것들',
  '가하',
  '걸어',
  '것이니',
];
const STOP = new Set([
  '있습니다',
  '생각합니다',
  '좋겠습니다',
  '것',
  '수',
  '등',
  '및',
  '현재',
  '이후',
  '경우',
  '대한',
  '대해',
  '위해',
  '통해',
  '같은',
  '그냥',
  '정도',
  '부분',
  '내용',
  '관련',
  '궁금합니다',
  '좋겠다',
  '모두',
  '많은',
  '많이',
  '조금',
  '사실',
  '또한',
  '그리고',
  '하지만',
  '그런',
  '이런',
  '저런',
  '어떤',
  '어느',
  '때문',
  '정말',
  '모든',
  '각',
  '더',
  '또',
  '다시',
  '우리',
  '저희',
  '회사',
  '구성원',
  '직원',
  '의견',
  '안건',
  '제안',
  '요청',
  '말씀',
  '부탁',
  '드립니다',
  '고려',
  '생각',
  '가능',
  '여부',
  '있으면',
  '있는지',
  '없는지',
  '것인지',
  '건가요',
  '되었으면',
  '했으면',
  '해주셨으면',
  '주셨으면',
  '바랍니다',
  '경우가',
  '이번',
  '앞서',
  '따로',
  '되어',
  '하여',
  '대해서',
  '다음',
  '페이지',
  '이어',
]);

const LOOSE_TAIL =
  /(고|며|면|게|히|서|지만|는지|은지|을까|다며|라며|니까|나요|까요|가요|세요|으며|춰진|지지)$/;
STOP_EXTRA.forEach(w => STOP.add(w));
const KEYWORDS = TOPICS.flatMap(t => t.words.map(([w]) => w))
  .filter(w => typeof w === 'string' && !w.includes(' '))
  .sort((a, b) => b.length - a.length);

export function tokens(text) {
  const out = [];
  for (let raw of clean(text).split(/[\s.,!?？！"'“”‘’()\[\]{}<>:;/\\|~·…\-–—=+*#%&^`]+/)) {
    if (!raw) continue;
    if (/^[A-Za-z]{2,}$/.test(raw)) {
      out.push(raw.length <= 4 ? raw.toUpperCase() : raw);
      continue;
    }
    if (!/[가-힣]/.test(raw)) continue;
    raw = raw.replace(/[^가-힣A-Za-z0-9]/g, '');
    const known = KEYWORDS.find(w => raw.startsWith(w) && raw.length - w.length <= 3);
    if (known) {
      out.push(known);
      continue;
    }
    for (const p of PARTICLES)
      if (raw.length > p.length && raw.endsWith(p)) {
        raw = raw.slice(0, -p.length);
        break;
      }
    for (const p of ['에', '에서', '으로', '로', '의'])
      if (raw.length > p.length + 1 && raw.endsWith(p)) {
        raw = raw.slice(0, -p.length);
        break;
      }
    if (/^\d/.test(raw) && !/^\d+층$/.test(raw)) continue;
    // "근무하", "진행되", "공유해"처럼 동사로 이어지는 말은 앞의 명사만 남깁니다.
    const stem = raw.match(/^([가-힣]{2,})(하|되|해|했|된|할|함|됨)$/);
    if (stem) raw = stem[1];
    if (
      raw.length < 2 ||
      STOP.has(raw) ||
      VERB_TAIL.test(raw) ||
      LOOSE_TAIL.test(raw) ||
      (raw.length >= 3 && /(야|어|니|인|적|들)$/.test(raw))
    )
      continue;
    out.push(raw);
  }
  return out;
}

/** 의견마다 한 번씩만 세어, 한 사람이 같은 말을 반복해도 크게 부풀지 않게 합니다. */
export function wordFrequencies(opinions, limit = 48) {
  const counts = new Map();
  for (const opinion of opinions) {
    for (const word of new Set(tokens(opinion.text))) {
      const entry = counts.get(word) || {word, count: 0, topics: new Map(), ids: []};
      entry.count += 1;
      entry.ids.push(opinion.id);
      entry.topics.set(opinion.topic, (entry.topics.get(opinion.topic) || 0) + 1);
      counts.set(word, entry);
    }
  }
  const all = [...counts.values()];
  const repeated = all.filter(e => e.count >= 2);
  return (repeated.length >= 24 ? repeated : all)
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, 'ko'))
    .slice(0, limit)
    .map(e => ({
      word: e.word,
      count: e.count,
      ids: e.ids,
      topic: [...e.topics.entries()].sort((a, b) => b[1] - a[1])[0][0],
    }));
}

/** 정리 문서에 붙여 넣을 표. 지난 분기 문서와 같은 "부서 | 근로자 의견 | 비고" 형식입니다. */
export function markdownTable(opinions) {
  const cell = value => clean(value).replace(/\|/g, '\\|').replace(/\n+/g, '<br>');
  const lead = o =>
    [o.context ? `[${o.context}]` : '', o.title ? `**${o.title}**` : ''].filter(Boolean).join(' ');
  const rows = opinions.map(
    o =>
      `| ${cell(o.department)} | ${cell([lead(o), o.text].filter(Boolean).join('\n'))} | ${cell(o.note)} |`,
  );
  return ['| 부서 | 근로자 의견 | 비고 |', '| --- | --- | --- |', ...rows].join('\n');
}
