/* 연간 연구기획: Vertical AI 자동 생성 파이프라인, 연구 단위(R), 기술 자산 매핑, KMS 전략.
 * 데이터는 이 파일에 고정해 두고, 화면은 render()가 그린다. 저장하거나 서버로 보내는 값은 없다. */
(function (global) {
  'use strict';

  const ASSET_L2 = {
    acquire: {label: '확보', tone: 'acquire', note: '원천을 활용 가능한 데이터로 만드는 기술'},
    discover: {label: '발굴', tone: 'discover', note: '문제를 찾아내는 기술'},
    standard: {label: '기준', tone: 'standard', note: '기준을 세우는 기술'},
    improve: {label: '개선', tone: 'improve', note: '지속적으로 성능을 고도화하는 기술'},
  };

  const GOAL = {
    eyebrow: '미래 목표',
    title: '명세만 입력하면 도메인 특화 에이전트가 자동으로 만들어지는 파이프라인',
    sub: 'One-click Vertical AI: 설계, 구축, 평가, 개선까지 사람의 수작업 없이',
  };

  const STRATEGIES = [
    {
      tone: 'acquire',
      label: '전략 1 · 핵심 경쟁력',
      title: 'KMS: 데이터와 지식의 구조화',
      text: '범용 모델 성능 경쟁 대신, 형식지와 암묵지를 가장 잘 구조화하는 데 집중',
      units: ['R0', 'R1', 'R2', 'R3'],
    },
    {
      tone: 'evaluate',
      label: '전략 2 · 회사의 주력',
      title: '평가가 개선을 이끈다',
      text: '같은 지식 구조로 커스텀 벤치마크를 만들고, 진단 평가로 고칠 곳을 정해 반복 개선',
      units: ['R8', 'R9', 'R6'],
    },
    {
      tone: 'plain',
      label: '전략 3',
      title: '파이프라인 자체의 구조화',
      text: '명세 수립부터 구축까지 각 단계를 입출력이 정의된 모듈로 연결',
      units: ['R7', 'R4', 'R5'],
    },
  ];

  /* 파이프라인의 11단계. out은 다음 단계로 넘기는 것(화살표 위 글씨). */
  const LANES = [
    {
      id: 'start',
      tone: 'plain',
      title: '시작: 명세',
      note: '무엇을 만들지, 어떻게 성공을 가를지 정합니다.',
      steps: [
        {
          n: 1,
          r: 'R7',
          title: '명세 수립',
          text: '목적, 사용 상황, 성공 기준',
          tags: [['new']],
          human: '예시 판정',
          out: [
            ['5', '요구사항 초안'],
            ['8', '대표 예시, 성공 기준'],
            ['2', '수집 범위 (R0, 향후)', 'later'],
          ],
        },
      ],
    },
    {
      id: 'kms',
      tone: 'acquire',
      title: 'KMS: 지식 관리 시스템',
      badge: '핵심 경쟁력',
      note: '형식지(문서)와 암묵지(전문가의 경험)를 하나의 지식 구조로 모읍니다.',
      steps: [
        {
          n: 2,
          title: '도메인 원천 데이터',
          text: '지금: 판례, 법령 등 문서',
          sub: '향후: 이미지, 영상',
          kind: 'explicit',
          out: [['3', '원본 파일']],
        },
        {
          n: 3,
          r: 'R1',
          title: '원천 데이터 파싱',
          text: 'OCR, DLA로 텍스트와 구조 정보로 변환',
          sub: '향후: 이미지, 영상 처리',
          tags: [['acquire', 18]],
          kind: 'explicit',
          out: [['4', '텍스트, 구조']],
        },
        {
          n: 4,
          r: 'R2',
          title: '온톨로지 구축',
          text: '문서 내(Intra), 문서 간(Inter) 개념과 관계를 구조화',
          sub: '예) 주차장과 가설건축물 연결',
          tags: [['acquire', 25]],
          kind: 'explicit',
          out: [
            ['6', '구조화된 지식'],
            ['8', '지식 구조, 채점 기준'],
            ['5', '빈 곳 (미확인 항목)'],
          ],
        },
        {
          n: 5,
          r: 'R3',
          title: '암묵지식, 암묵요구 도출',
          text: '온톨로지의 빈 곳을 질문과 행동 분석으로 채워 구조에 반영',
          tags: [['standard', 22], ['acquire', 25], ['new']],
          kind: 'tacit',
          out: [
            ['4', '도출한 암묵지식'],
            ['6', '확정 요구사항 + 평가 기준'],
          ],
          aside: {
            title: '전문가, 사용자',
            text: '인터뷰 응답, 행동 데이터를 줍니다. 질문 범위는 R3가 정합니다.',
            human: '응답 자체가 사람',
          },
        },
        {
          title: '민감 정보, 권한 처리',
          text: 'KMS 전체에 적용',
          tags: [['acquire', 25]],
          side: true,
        },
      ],
    },
    {
      id: 'build',
      tone: 'build',
      title: '에이전트 자동 구축 (Auto-Build)',
      note: '확정된 요구사항과 지식 구조로 에이전트를 설계하고 만듭니다.',
      steps: [
        {
          n: 6,
          r: 'R4',
          title: 'Meta-Agent 설계',
          text: '요구사항과 지식 구조로 워크플로, 도구, 프롬프트 자동 설계',
          tags: [['discover', 21], ['poc']],
          out: [['7', '에이전트 설계도']],
        },
        {
          n: 7,
          r: 'R5',
          title: 'Vertical AI 구축',
          text: '설계도와 지식을 동작하는 AI로',
          sub: 'APO 우선, 필요 시 효율적 학습',
          tags: [['improve', 20]],
          out: [['9', 'Vertical AI vN']],
        },
        {
          n: 10,
          r: 'R6',
          title: '개선 실행',
          text: '약점 타깃 데이터 합성, 회귀와 과적합 점검 후 재구축',
          tags: [['improve', 24], ['new']],
          out: [['7', '재구축']],
        },
      ],
    },
    {
      id: 'evaluate',
      tone: 'evaluate',
      title: '평가: 커스텀 벤치마크와 진단 평가',
      badge: '회사의 주력',
      note: 'R8은 생성 LLM, R9는 평가 LLM이 돌립니다. 이 두 LLM을 잘 만드는 것이 팀과 회사의 목표이며, 사람 확인이 줄어드는 정도가 엔진이 좋아졌는지 보는 지표가 됩니다.',
      steps: [
        {
          n: 8,
          r: 'R8',
          title: '커스텀 벤치마크 생성',
          text: '명세와 지식 구조로 Vertical 맞춤 문항, 정답, 채점 기준 생성',
          tags: [['improve', 24], ['standard', 22]],
          human: '표본 검수',
          out: [['9', '커스텀 벤치마크 (문항, 정답, 채점 기준)']],
          engine: {
            label: '엔진: 생성 LLM',
            text: '문항, 정답, 기준 생성',
            tags: [['new']],
          },
        },
        {
          n: 9,
          r: 'R9',
          title: '평가 (진단)',
          text: '정답 여부를 넘어 틀린 이유와 근거의 신뢰성까지 판정하고, 고칠 곳을 정한다',
          tags: [['discover', 21], ['new', '원인 진단']],
          human: '평가 LLM과 사람 판정이 어긋나는 영역',
          out: [
            ['11', '충족: 납품'],
            ['10', '적용, 근거 문제: R6 개선 실행'],
            ['4', '지식 부족: KMS 빈 곳으로 등록'],
          ],
          engine: {
            label: '엔진: 평가 LLM (Judge, 보상 모델)',
            text: '판정하고 원인을 진단. 판단 근거와 반박 이력은 엔진 고도화 데이터로 (발굴 #21)',
            tags: [['standard', 22]],
          },
        },
      ],
    },
    {
      id: 'deliver',
      tone: 'final',
      title: '결과',
      steps: [
        {
          n: 11,
          title: '최종 결과',
          text: '최적의 Vertical AI + 평가 리포트',
          human: '최종 승인',
          final: true,
        },
      ],
    },
  ];

  /* 연구 단위 (R). 번호는 식별용이며 순서와는 무관하다. */
  const UNITS = [
    {r: 'R7', title: '명세 수립', text: '목적, 상황, 성공 기준을 대화와 예시로 받아 구조화', tags: [['new']]},
    {
      r: 'R0',
      title: '데이터 수집',
      text: '향후 과제. 명세에 맞는 데이터 자동 수집',
      tags: [['acquire', 18], ['new']],
      later: true,
    },
    {
      r: 'R1',
      title: '원천 데이터 파싱',
      text: '순서 복원, 표 데이터 변환(ATA), 모달리티 확장',
      tags: [['acquire', 18]],
      tone: 'acquire',
    },
    {
      r: 'R2',
      title: '온톨로지 구축',
      text: '데이터 그래프 구조화와 그 고도화',
      tags: [['acquire', 25]],
      tone: 'acquire',
    },
    {
      r: 'R3',
      title: '암묵지식, 암묵요구',
      text: '정성 기준 분해, 빈 곳 채우기(신규)',
      tags: [['standard', 22], ['acquire', 25]],
      tone: 'acquire',
    },
    {r: 'R4', title: 'Meta-Agent', text: 'Meta-agent 설계 자동화 PoC', tags: [['discover', 21]]},
    {
      r: 'R5',
      title: '구축',
      text: '프롬프트 자동 탐색(CALM), 단일 모듈화, 학습 범위 축소',
      tags: [['improve', 20]],
    },
    {
      r: 'R6',
      title: '개선 실행',
      text: 'Failure 기반 데이터 조합, 회귀 점검(신규)',
      tags: [['improve', 24], ['new']],
      tone: 'evaluate',
    },
    {
      r: 'R8',
      title: '커스텀 벤치마크 생성',
      text: '평가 대표성, 오염 진단, 텍소노미 기반 생성',
      tags: [['improve', 24], ['standard', 22]],
      tone: 'evaluate',
    },
    {
      r: 'R9',
      title: '평가 (진단)',
      text: '관점 다양성(GIFT), 취약점 Detect, 원인 진단(신규)',
      tags: [['discover', 21]],
      tone: 'evaluate',
    },
  ];

  /* 기술 자산 매핑: L2 대분류, L3 중분류, L4 소분류. n=true는 아직 자산 목록에 없는 신규 후보. */
  const ASSETS = [
    {
      l2: 'acquire',
      l3: [
        {
          no: 18,
          title: '원천 문서의 구조, 관계 복원을 통한 LLM-Ready 데이터 전처리 기술',
          l4: [
            ['다단, 인포그래픽, 비선형 레이아웃에서의 순서 복원 및 인식', 'R1'],
            ['표 형식 데이터를 LLM이 학습 가능한 줄글 형태로 변환 (ATA)', 'R1'],
            ['원천 데이터의 구조화 모달리티 확장 (이미지, 영상)', 'R1'],
            ['명세 기반 원천 데이터 수집', 'R0', true],
          ],
        },
        {
          no: 25,
          title: '도메인 지식, 업무 절차를 반영한 LLM-Ready 데이터 설계, 구축 기술',
          l4: [
            ['데이터 그래프 구조화 (온톨로지)', 'R2'],
            ['데이터 그래프 구조화 고도화 (온톨로지)', 'R2'],
            ['커스텀화된 민감 정보, 권한 처리', 'KMS 전체'],
            ['전문가의 실무 워크플로우 기반 시나리오 그래프 및 데이터 합성', 'R3'],
            ['지식 구조의 빈 곳을 전문가 인터뷰와 행동 데이터로 채우는 기술', 'R3', true],
          ],
        },
      ],
    },
    {
      l2: 'discover',
      l3: [
        {
          no: 21,
          title: '멀티에이전트 기반 기준 내외 취약점 발굴 기술',
          l4: [
            ['에이전트 간 자동화된 관점 다양성 확보 (GIFT, AAAI 2027 투고)', 'R9'],
            ['Meta-agent 설계 자동화 PoC', 'R4'],
            ['멀티 에이전트를 활용한 취약점 (예: 할루시네이션) Detect', 'R9'],
            ['에이전트 간 판단 근거, 반박, 수정 이력을 추적 데이터로 정제', 'R9, 평가 엔진'],
            ['실패 원인(지식 부족, 적용 실패, 근거 오류)을 진단해 고칠 곳으로 연결', 'R9', true],
          ],
        },
      ],
    },
    {
      l2: 'standard',
      l3: [
        {
          no: 22,
          title: '도메인 암묵 기준의 명시화를 통한 평가 루브릭 자동 구축 기술',
          l4: [
            ['사람, 그룹마다 다른 정성 개념을 판별 가능한 세부 항목과 판정 근거로 분해', 'R3, R8'],
            ['주어진 암묵 기준을 명확히 이해하는 보상 모델 개발', '평가 엔진'],
            ['모호한 규제, 가이드라인을 구체적 텍소노미로 전환하고 데이터 생성', 'R8'],
            ['대화와 예시로 과업 명세(요구사항, 성공 기준)를 수립', 'R7', true],
            ['평가 LLM과 사람 판정이 어긋나는 영역을 골라 사람에게 보내는 기술', '사람 확인', true],
          ],
        },
      ],
    },
    {
      l2: 'improve',
      l3: [
        {
          no: 20,
          title: '신규 과업 시 재학습을 최소화하여 적용하는 저비용 개선 기술',
          l4: [
            ['대상 태스크 정의로부터 적합 프롬프트를 자동 탐색, 튜닝 (CALM, AAAI 2027 투고)', 'R5'],
            ['다수 에이전트 호출로 얻던 성능 이득을 단일 모듈로 재현', 'R5'],
            ['모델의 학습 범위를 축소', 'R5'],
          ],
        },
        {
          no: 24,
          title: '모델 취약 영역을 메우는 데이터 구성 설계 기술',
          l4: [
            ['데이터 단위의 한계 기여도 추정', 'R6'],
            ['데이터 내 Failure 기반 수정개선용 데이터 조합', 'R6'],
            ['멀티 에이전트를 활용한 평가 대표성 설계', 'R8'],
            ['기존 벤치마크 내 오염 진단', 'R8'],
            ['개선 후 회귀, 과적합 점검', 'R6', true],
            ['지식 구조로부터 문항, 정답, 채점 기준을 생성하는 모델 (생성 LLM)', 'R8 엔진', true],
          ],
        },
      ],
    },
  ];

  const KMS = {
    intro:
      'Hansen, Nohria, Tierney (1999)는 기업의 지식관리 전략을 코드화와 개인화로 나누고, 어느 쪽을 택하느냐에 따라 경제성 모델, 정보기술, 인력 관리가 모두 달라진다고 보았습니다. 우리 KMS의 성격을 정하는 기준으로 이 틀을 씁니다.',
    kinds: [
      {
        tone: 'acquire',
        title: '형식지 (Explicit Knowledge)',
        text: '문서로 옮겨 적을 수 있는 지식입니다. 책, 파일, 문서, 데이터베이스, 업무 절차서, 체크리스트, 사용법 영상처럼 기록된 형태로 존재하며, KMS가 가장 쉽게 다룰 수 있는 지식입니다.',
      },
      {
        tone: 'improve',
        title: '암묵지 (Tacit Knowledge)',
        text: '경험과 몸으로 익힌 감각처럼 말이나 글로 옮기기 어려운 지식입니다. 직관에 가깝고, 경험과 실천에서 나옵니다.',
      },
    ],
    head: ['구분', '코드화 전략 (Codification)', '개인화 전략 (Personalization)', '우리 KMS에서는'],
    rows: [
      [
        '다루는 지식',
        '문서와 데이터베이스로 옮긴 형식지',
        '사람에게 남아 있는 암묵지',
        '형식지는 R1, R2로 구조화하고, 암묵지는 R3로 끌어내 같은 구조에 편입',
      ],
      [
        '경쟁 전략',
        '검증된 지식을 재사용해 빠르고 믿을 수 있는 표준화된 결과 제공',
        '개인의 전문성을 모아 고유한 문제에 창의적인 맞춤 해법 제공',
        '한 번 만든 지식 구조를 여러 Vertical AI 구축에 반복해서 재사용',
      ],
      [
        '경제성 모델',
        '재사용 경제: 지식 자산에 한 번 투자하고 여러 번 재사용',
        '전문가 경제: 맞춤형 해법에 높은 가격, 소수 정예',
        '재사용 경제. 지식 구조가 쌓일수록 다음 Vertical의 구축 비용이 줄어든다는 가설',
      ],
      [
        '지식 관리 방식',
        '사람에서 문서로: 문서화해 저장하고 누구나 꺼내 씀',
        '사람과 사람 사이: 아는 사람을 연결해 대화로 전달',
        '사람에서 구조로: LLM 인터뷰와 행동 분석으로 암묵지를 끌어내 구조에 기록',
      ],
      [
        '정보기술',
        '문서 저장소, 색인, 검색, 표준 양식에 대규모 투자',
        '전문가 찾기, 화상회의, 메신저 등 소통 지원 위주의 적정 투자',
        '파싱(R1), 온톨로지(R2), 인터뷰 에이전트(R3), 자동 구축 파이프라인(R4~R6)',
      ],
      [
        '사람의 역할',
        '재사용에 맞는 인재, 문서 등록 기여를 보상',
        '창의적 문제 해결형 인재, 멘토링과 직접 공유를 보상',
        '전문가는 인터뷰 응답과 결과 검증에 집중하고, 나머지는 자동화',
      ],
      [
        '적합한 경우',
        '업무가 표준화되고 반복되는 조직',
        '변화가 빠르고 창의성과 전문성이 중요한 조직',
        '반복되는 Vertical 구축은 코드화로, 도메인 전문가의 판단은 R3로 흡수',
      ],
    ],
    rule: {
      title: '80:20 원칙',
      text: '한 전략에 약 80%, 다른 전략에 약 20%를 둡니다. 두 전략을 같은 비중으로 추구하면 어느 쪽도 제대로 되지 않는다는 것이 Hansen 등의 권고입니다.',
      source:
        "출처: Hansen, M. T., Nohria, N., & Tierney, T. (1999). What's Your Strategy for Managing Knowledge? Harvard Business Review, March-April 1999.",
    },
    split: {
      title: '우리 KMS의 배분 (제안, 팀 결정 필요)',
      codify: 80,
      personal: 20,
      text: '차별점은 개인화 영역(암묵지)을 사람 사이의 대화로 남겨 두지 않고, LLM으로 끌어내 코드화 영역으로 옮기는 데 있습니다. 20에 해당하는 지식을 점점 80 쪽으로 흡수하는 것이 R3의 역할입니다.',
    },
  };

  const STEP_NAMES = [
    '명세 수립',
    '원천 데이터',
    '파싱',
    '온톨로지',
    '암묵지 채우기',
    'Meta-Agent',
    '구축',
    '벤치마크',
    '평가',
    '개선 실행',
    '납품',
  ];
  const EXAMPLES = [
    {
      title: '예시 1. 법률 AI 판례 검색봇',
      steps: [
        '건축 인허가 담당자용 판례 검색봇. 성공 기준: 관련 판례가 상위 5건 안에 든다',
        '건축 관련 판례 문서. 향후 도면 이미지, 현장 영상까지',
        '다단 편집된 판결문의 읽기 순서를 복원하고, 별표(표)를 줄글로 변환',
        '주차장, 가설건축물, 건축법 제20조를 개념과 관계로 연결',
        '빈 곳: 지하주차장과 가설건축물의 관계. 변호사에게 물어 채운다. 다른 예: 교사의 "창의적이다" 기준',
        '질의 해석, 온톨로지 확장 검색, 쟁점 정리, 판례 요약 순서로 에이전트 설계',
        '쟁점 정리 단계의 프롬프트를 APO로 자동 튜닝',
        '문항 "지하주차장 지을 수 있나?", 정답 판례 목록, 채점 기준 "쟁점을 맞게 짚었는가"',
        '판례를 못 찾음: 지식 부족. 쟁점을 잘못 짚음: 적용 실패. 없는 판례 번호 인용: 근거 오류',
        '적용 실패 사례로 수정 데이터를 만들어 재구축하고, 기존 정답 문항이 유지되는지 확인',
        '판례 검색봇과 평가 리포트(정답률, 실패 원인, 근거 신뢰성)를 함께 전달',
      ],
    },
    {
      title: '예시 2. 증권사 고객응대(CS) 챗봇',
      steps: [
        'CS팀 고객응대 챗봇. 성공 기준: 3초 이내에 근거와 함께 답변',
        '포맷이 제각각인 PDF, PPTX 매뉴얼. 손으로 올려 지식의 충돌과 중복이 많다',
        '수수료 PDF 속 해외거래 수수료 그림과 거래 시간 표에서 수치를 읽어 줄글로 변환',
        '프랑스, 유럽 시장, 유럽 거래 가능 시간, 해외거래 수수료를 연결. 충돌, 중복 문서도 정리',
        '빈 곳 예: 매뉴얼끼리 수치가 다를 때 어느 쪽이 우선인가. CS 담당자에게 물어 채운다',
        '질문을 수수료와 거래 시간으로 나눠 각각 근거를 찾고 합치는 구조. 3초 제약을 반영',
        'APO로 프롬프트를 튜닝하고, 여러 번 호출하던 구조를 단일 모듈로 줄여 3초를 맞춘다',
        '문항 "프랑스 거래 시 수수료와 거래 가능 시간은?", 정답과 근거 위치(수수료 그림, 유럽 거래 시간 표)',
        '프랑스를 유럽으로 못 이음: 지식 부족. 표는 찾고 다른 지역 수치를 읽음: 적용 실패. 3초 초과도 판정',
        '유럽 국가 질문을 보강한 데이터로 재구축하고, 기존 국내 거래 문항이 유지되는지 확인',
        'CS 챗봇과 평가 리포트(정답률, 근거 정확도, 응답 시간)를 함께 전달',
      ],
    },
  ];

  const TABS = [
    ['pipeline', '파이프라인'],
    ['units', '연구 단위 (R)'],
    ['assets', '기술 자산 매핑'],
    ['kms', 'KMS 전략'],
    ['examples', '예시로 따라가기'],
    ['originals', '원본 그림'],
  ];

  /* 원본 보드 3장을 그대로 뜬 그림. 크기는 원본 보드의 가로, 세로(px). */
  const FIGURES = [
    {
      key: 'pipeline',
      title: 'Vertical AI 자동 생성 파이프라인',
      note: '목표, 전략, 11단계 흐름도, 예시 따라가기, 연구 단위(R)',
      file: 'plan/pipeline.webp?v=1',
      width: 2560,
      height: 2280,
    },
    {
      key: 'kms',
      title: 'KMS 전략: 코드화와 개인화',
      note: '형식지·암묵지, 코드화와 개인화 비교, 80:20 원칙',
      file: 'plan/kms.webp?v=1',
      width: 1600,
      height: 1320,
    },
    {
      key: 'assets',
      title: '기술 자산 매핑 (L2, L3, L4)',
      note: '확보·발굴·기준·개선 자산과 연구 단위(R)의 연결',
      file: 'plan/assets.webp?v=1',
      width: 1760,
      height: 1360,
    },
  ];

  let tab = 'pipeline';
  let exampleIndex = 0;

  function render(host, options = {}) {
    const esc =
      options.escape ||
      (v =>
        String(v).replace(
          /[&<>"']/g,
          c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
        ));
    const circled = n => `<span class="ap-num" aria-hidden="true">${n}</span>`;
    const tag = ([kind, no]) =>
      kind === 'new'
        ? `<span class="ap-tag ap-tag-new">${esc(no || '신규 후보')}</span>`
        : kind === 'poc'
          ? '<span class="ap-tag ap-tag-poc">PoC</span>'
          : `<span class="ap-tag ap-tag-${kind}" title="L3 #${no}">${esc(ASSET_L2[kind].label)} #${no}</span>`;
    const tags = list => (list && list.length ? `<div class="ap-tags">${list.map(tag).join('')}</div>` : '');
    const human = text =>
      text ? `<span class="ap-human" title="사람이 확인하는 지점">사람 확인: ${esc(text)}</span>` : '';

    function stepCard(s) {
      if (s.final)
        return `<article class="ap-step ap-step-final">${circled(s.n)}<div><strong>${esc(s.title)}</strong><p>${esc(s.text)}</p>${human(s.human)}</div></article>`;
      const outs = (s.out || [])
        .map(
          ([to, label, mode]) =>
            `<li class="${mode === 'later' ? 'is-later' : ''}"><span class="ap-arrow" aria-hidden="true">→</span>${circled(to)}<span>${esc(label)}</span></li>`,
        )
        .join('');
      return `<article class="ap-step${s.side ? ' ap-step-side' : ''}${s.kind ? ` ap-kind-${s.kind}` : ''}">
        <header>${s.n ? circled(s.n) : ''}${s.r ? `<span class="ap-r">${esc(s.r)}</span>` : ''}<strong>${esc(s.title)}</strong></header>
        <p>${esc(s.text)}</p>${s.sub ? `<p class="ap-sub">${esc(s.sub)}</p>` : ''}
        ${s.aside ? `<div class="ap-aside"><strong>${esc(s.aside.title)}</strong><span>${esc(s.aside.text)}</span>${human(s.aside.human)}</div>` : ''}
        ${tags(s.tags)}${human(s.human)}
        ${outs ? `<ul class="ap-out" aria-label="다음으로 넘기는 것">${outs}</ul>` : ''}
        ${s.engine ? `<div class="ap-engine"><strong>${esc(s.engine.label)}</strong><span>${esc(s.engine.text)}</span>${tags(s.engine.tags)}</div>` : ''}
      </article>`;
    }

    function pipelineHTML() {
      const lanes = LANES.map(
        lane => `<section class="ap-lane ap-lane-${lane.tone}" aria-label="${esc(lane.title)}">
          <header class="ap-lane-head"><h3>${esc(lane.title)}</h3>${lane.badge ? `<span class="ap-badge">${esc(lane.badge)}</span>` : ''}</header>
          ${lane.note ? `<p class="ap-lane-note">${esc(lane.note)}</p>` : ''}
          <div class="ap-steps">${lane.steps.map(stepCard).join('')}</div>
        </section>`,
      );
      const loops = `<aside class="ap-loops"><h3>되먹임 고리</h3><ul>
        <li><strong>지식 부족</strong><span>평가(9)에서 지식 부족으로 판정되면 KMS의 빈 곳으로 등록해 온톨로지(4)와 암묵지 도출(5)로 돌려보냅니다.</span></li>
        <li><strong>적용, 근거 문제</strong><span>개선 실행(10)이 약점 타깃 데이터를 만들고 구축(7)을 다시 돌립니다.</span></li>
        <li><strong>충족</strong><span>기준을 채우면 최종 결과(11)로 보내고 사람이 최종 승인합니다.</span></li>
      </ul></aside>`;
      return `<div class="ap-pipeline">${lanes.join('')}${loops}</div>
        <p class="ap-legend">기술 자산 꼬리표(확보·발굴·기준·개선 + 번호)는 L2와 L3 번호입니다. <span class="ap-tag ap-tag-new">신규 후보</span> 는 아직 자산 목록에 없는 기술이고, 숫자 동그라미는 예시 순서입니다. <span class="ap-human">사람 확인</span> 은 사람이 판단하는 지점입니다. 점선 항목은 향후 과제입니다.</p>`;
    }

    function unitsHTML() {
      return `<div class="ap-units">${UNITS.map(
        u => `<article class="ap-unit${u.later ? ' is-later' : ''} ${u.tone ? `ap-unit-${u.tone}` : ''}">
          ${tags(u.tags)}<h3><span class="ap-r">${esc(u.r)}</span>${esc(u.title)}</h3><p>${esc(u.text)}</p></article>`,
      ).join('')}</div><p class="ap-legend">연구 단위 번호는 식별용이며 순서와는 무관합니다. 파이프라인 위치는 파이프라인 탭에서 확인합니다.</p>`;
    }

    function assetsHTML() {
      return `<p class="ap-lead">회사의 기술 자산 체계(L2 대분류, L3 중분류, L4 소분류)와 파이프라인 연구 단위(R)의 연결입니다. 오른쪽 꼬리표는 해당 L4가 쓰이는 연구 단위이며, 점선 항목은 아직 자산 목록에 없는 신규 후보입니다.</p>
        <div class="ap-assets">${ASSETS.map(col => {
          const l2 = ASSET_L2[col.l2];
          return `<section class="ap-l2 ap-l2-${l2.tone}"><header><span>L2</span><h3>${esc(l2.label)}</h3><p>${esc(l2.note)}</p></header>${col.l3
            .map(
              l3 => `<div class="ap-l3"><h4>L3 #${l3.no}</h4><p>${esc(l3.title)}</p><ul>${l3.l4
                .map(
                  ([text, unit, isNew]) =>
                    `<li class="${isNew ? 'is-new' : ''}">${isNew ? '<small>신규 후보</small>' : ''}<span>${esc(text)}</span><b>${esc(unit)}</b></li>`,
                )
                .join('')}</ul></div>`,
            )
            .join('')}</section>`;
        }).join('')}</div>`;
    }

    function kmsHTML() {
      const k = KMS;
      return `<p class="ap-lead">${esc(k.intro)}</p>
        <div class="ap-kinds">${k.kinds.map(x => `<article class="ap-kind ap-kind-${x.tone}"><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></article>`).join('')}</div>
        <div class="ap-table-wrap"><table class="ap-table"><thead><tr>${k.head.map((h, i) => `<th scope="col"${i === 3 ? ' class="is-ours"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${k.rows
          .map(
            row =>
              `<tr><th scope="row">${esc(row[0])}</th>${row
                .slice(1)
                .map((c, i) => `<td${i === 2 ? ' class="is-ours"' : ''}>${esc(c)}</td>`)
                .join('')}</tr>`,
          )
          .join('')}</tbody></table></div>
        <div class="ap-split-grid">
          <article class="ap-rule"><h3>${esc(k.rule.title)}</h3><p>${esc(k.rule.text)}</p><small>${esc(k.rule.source)}</small></article>
          <article class="ap-split"><h3>${esc(k.split.title)}</h3>
            <div class="ap-bar" role="img" aria-label="코드화 ${k.split.codify}, 개인화 ${k.split.personal}"><span style="flex:${k.split.codify}">코드화 ${k.split.codify}</span><span style="flex:${k.split.personal}">개인화 ${k.split.personal}</span></div>
            <p>${esc(k.split.text)}</p></article>
        </div>`;
    }

    function examplesHTML() {
      const ex = EXAMPLES[exampleIndex];
      return `<div class="ap-example-switch" role="group" aria-label="예시 선택">${EXAMPLES.map(
        (e, i) =>
          `<button type="button" data-example="${i}" aria-pressed="${i === exampleIndex}">${esc(e.title)}</button>`,
      ).join('')}</div>
        <p class="ap-lead">숫자는 파이프라인의 단계 번호와 같습니다. 내용은 설명용 예시입니다.</p>
        <ol class="ap-example">${ex.steps
          .map(
            (text, i) =>
              `<li>${circled(i + 1)}<div><strong>${esc(STEP_NAMES[i])}</strong><p>${esc(text)}</p></div></li>`,
          )
          .join('')}</ol>`;
    }

    function originalsHTML() {
      return `<p class="ap-lead">정리하기 전의 원본 그림입니다. 그림을 누르면 원래 크기로 열립니다. 위 탭의 내용은 이 그림을 글로 다시 정리한 것입니다.</p>
        <div class="ap-figures">${FIGURES.map(
          f => `<figure class="ap-figure">
            <button type="button" class="ap-figure-open" data-ap-zoom="${f.key}" aria-label="${esc(f.title)} 원래 크기로 열기">
              <img src="${f.file}" alt="${esc(f.title)}: ${esc(f.note)}" width="${f.width}" height="${f.height}" loading="lazy" decoding="async">
              <span class="ap-zoom-hint" aria-hidden="true">크게 보기</span>
            </button>
            <figcaption><strong>${esc(f.title)}</strong><span>${esc(f.note)}</span></figcaption>
          </figure>`,
        ).join('')}</div>
        <dialog class="ap-lightbox" aria-label="원본 그림 크게 보기"><div class="ap-lightbox-bar"><strong></strong><button type="button" class="ap-lightbox-close" aria-label="닫기">닫기</button></div><div class="ap-lightbox-scroll"><img alt=""></div></dialog>`;
    }

    const panels = {
      pipeline: pipelineHTML,
      units: unitsHTML,
      assets: assetsHTML,
      kms: kmsHTML,
      examples: examplesHTML,
      originals: originalsHTML,
    };

    host.innerHTML = `<div class="annual-plan">
      <section class="ap-hero">
        <article class="ap-goal"><span>${esc(GOAL.eyebrow)}</span><h2>${esc(GOAL.title)}</h2><p>${esc(GOAL.sub)}</p></article>
        ${STRATEGIES.map(
          s => `<article class="ap-strategy ap-strategy-${s.tone}"><span>${esc(s.label)}</span><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p><small>관련 연구 단위: ${s.units.map(esc).join(', ')}</small></article>`,
        ).join('')}
      </section>
      <div class="ap-tabs" role="tablist" aria-label="연간 연구기획 보기">${TABS.map(
        ([key, label]) =>
          `<button type="button" role="tab" id="ap-tab-${key}" data-ap-tab="${key}" aria-selected="${key === tab}" aria-controls="ap-panel" tabindex="${key === tab ? 0 : -1}">${esc(label)}</button>`,
      ).join('')}</div>
      <div class="ap-panel" id="ap-panel" role="tabpanel" aria-labelledby="ap-tab-${tab}">${panels[tab]()}</div>
    </div>`;

    host.querySelectorAll('[data-ap-tab]').forEach(button => {
      button.onclick = () => {
        tab = button.dataset.apTab;
        render(host, options);
        host.querySelector(`[data-ap-tab="${tab}"]`)?.focus();
      };
      button.onkeydown = event => {
        const keys = TABS.map(t => t[0]);
        const at = keys.indexOf(tab);
        const next =
          event.key === 'ArrowRight'
            ? keys[(at + 1) % keys.length]
            : event.key === 'ArrowLeft'
              ? keys[(at + keys.length - 1) % keys.length]
              : '';
        if (!next) return;
        event.preventDefault();
        tab = next;
        render(host, options);
        host.querySelector(`[data-ap-tab="${tab}"]`)?.focus();
      };
    });
    const box = host.querySelector('.ap-lightbox');
    if (box) {
      const close = () => {
        if (box.open) box.close();
      };
      host.querySelectorAll('[data-ap-zoom]').forEach(button => {
        button.onclick = () => {
          const f = FIGURES.find(x => x.key === button.dataset.apZoom);
          const big = box.querySelector('img');
          big.src = f.file;
          big.alt = f.title;
          big.width = f.width;
          big.height = f.height;
          box.querySelector('strong').textContent = f.title;
          box.showModal();
        };
      });
      box.querySelector('.ap-lightbox-close').onclick = close;
      box.addEventListener('click', event => {
        if (event.target === box) close();
      });
    }
    host.querySelectorAll('[data-example]').forEach(button => {
      button.onclick = () => {
        exampleIndex = Number(button.dataset.example);
        render(host, options);
      };
    });
  }

  global.ResearchAnnualPlan = {render, data: {LANES, UNITS, ASSETS, KMS, EXAMPLES}};
})(window);
