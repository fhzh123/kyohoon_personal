// Placeholder for icons (user will insert images here)
const IconPlaceholder = ({src, alt}) => (
  <div
    className={`resume-publication-icon ${src.includes('FcVbAU7d') || src.includes('/acm.svg') ? 'resume-publication-icon--compact' : ''}`}
  >
    {src && <img src={src} alt={alt} width="24" height="24" />}
  </div>
);

const internationalPublications_ = [
  {
    title: 'KG-Neighbor: Knowledge-Guided Neighborhood Construction for Embedding Visualization',
    author:
      'Chang Won Kim, Jaewook Lee, Haeun Min, JunNyeong Jeong, Minwoo Sim, Barom Kang and <strong>Kyohoon Jin</strong>',
    journal: 'ACM International Conference on Web Search and Data Mining (WSDM 2027), Findings',
    year: '2027',
    link: 'https://arxiv.org/abs/2611.07246v2',
    icon: <IconPlaceholder src="/icons/acm.svg" alt="ACM" />,
  },
  {
    title:
      'MHTS: Multi-Hop Tree Structure Framework for Generating Difficulty-Controllable QA Datasets for RAG Evaluation',
    author:
      'Jeongsoo Lee, Daeyong Kwon, <strong>Kyohoon Jin</strong>, Junnyeong Jeong, Minwoo Sim and Minwoo Kim',
    journal: 'The Fifteenth biennial Language Resources and Evaluation Conference (LREC 2026)',
    year: '2026',
    link: 'https://arxiv.org/abs/2504.08756/', // Actual link to paper
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1838978635316772864/JXCTCOQO.jpg"
        alt="ELRA"
      />
    ),
  },
  {
    title:
      'CoBA: Counterbias Text Augmentation for Mitigating Various Spurious Correlations via Semantic Triples',
    author:
      '<strong>Kyohoon Jin</strong>, Juhwan Choi, Jungmin Yun, Junho Lee, Soojin Jang and Youngbin Kim',
    journal: 'The 2025 Conference on Empirical Methods in Natural Language Processing (EMNLP 2025)',
    year: '2025',
    link: 'https://aclanthology.org/2025.emnlp-main.520/', // Actual link to paper
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 1"
      />
    ),
  },
  {
    title: 'GRADE: Generating multi-hop QA and fine-gRAined Difficulty matrix for RAG Evaluation',
    author: 'Jeongsoo Lee, Daeyong Kwon and <strong>Kyohoon Jin</strong>',
    journal:
      'The 2025 Conference on Empirical Methods in Natural Language Processing (EMNLP 2025) Findings',
    year: '2025',
    link: 'https://aclanthology.org/2025.findings-emnlp.236/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 2"
      />
    ),
  },
  {
    title:
      'Plug-in and Fine-tuning: Bridging the Gap between Small Language Models and Large Language Models',
    author:
      'Kyeonghyun Kim, Jinhee Jang, Juhwan Choi, Yoonji Lee, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'The 63rd Annual Meeting of the Association for Computational Linguistics (ACL 2025)',
    year: '2025',
    link: 'https://aclanthology.org/2025.acl-long.271/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 4"
      />
    ),
  },
  {
    title: 'SummPilot: Bridging Efficiency and Customization for Interactive Summarization System',
    author:
      'Jungmin Yun, Juhwan Choi, <strong>Kyohoon Jin</strong>, Soojin Jang, Jinhee Jang and Youngbin Kim',
    journal: 'The 39th AAAI Conference on Artificial Intelligence (AAAI 2025) Demonstration',
    year: '2025',
    link: 'https://ojs.aaai.org/index.php/AAAI/article/view/35380',
    icon: (
      <IconPlaceholder
        src="https://cdn.theorg.com/e58822e9-df31-4b43-86c5-a6ccbe26821c_medium.jpg"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title:
      'KICK: Korean Football In-game Conversation State Tracking Dataset for Dialogue and Turn Level Evaluation',
    author:
      'Sangmin Song, Juhyoung Park, Juhwan Choi, Junho Lee, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'Engineering Applications of Artificial Intelligence (EAAI) Vol. 139, 2025',
    year: '2025',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0952197624017305',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title: 'PRISM: Personalizing Reporting with Intelligent Summarization through Multiple Frames',
    author: '<strong>Kyohoon Jin</strong>, Sejin Paik, Jungmin Yun, Soojin Jang and Youngbin Kim',
    journal: 'IEEE Access, Vol. 12, 2024',
    year: '2024',
    link: 'https://ieeexplore.ieee.org/document/10766499',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="International Pub Icon 5" />,
  },
  {
    title: 'Multi-News+: Cost-efficient Dataset Cleansing via LLM-based Data Annotation',
    author: 'Juhwan Choi, Jungmin Yun, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'The 2024 Conference on Empirical Methods in Natural Language Processing (EMNLP 2024)',
    year: '2024',
    link: 'https://aclanthology.org/2024.emnlp-main.2/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title: 'ETA: Enriching Typos Automatically from Real-World Corpora for Few-Shot Learning',
    author: 'Seunguk Yu, Yeonghwa Kim, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: '2024 International Conference On Consumer Electronics Asia (ICCE-Asia 2024)',
    year: '2024',
    link: 'https://ieeexplore.ieee.org/document/10773956/',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="International Pub Icon 5" />,
  },
  {
    title:
      'Enhancing Effectiveness and Robustness in a Low-Resource Regime via Decision-Boundary-aware Data Augmentation',
    author: '<strong>Kyohoon Jin</strong>, Junho Lee, Juhwan Choi, Sangmin Song and Youngbin Kim',
    journal:
      'Proceedings of the 2024 Joint International Conference on Computational Linguistics, Language Resources and Evaluation (LREC-COLING 2024)',
    year: '2024',
    link: 'https://aclanthology.org/2024.lrec-main.525/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title:
      'AutoAugment Is What You Need: Enhancing Rule-based Augmentation Methods in Low-resource Regimes',
    author: 'Juhwan Choi, <strong>Kyohoon Jin</strong>, Junho Lee, Sangmin Song and Youngbin Kim',
    journal:
      'Proceedings of the 18th Conference of the European Chapter of the Association for Computational Linguistics: Student Research Workshop (EACL Workshop 2024)',
    year: '2024',
    link: 'https://aclanthology.org/2024.eacl-srw.1/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title: 'GPTs Are Multilingual Annotators for Sequence Generation Tasks',
    author: 'Juhwan Choi, Eunju Lee, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal:
      'Proceedings of the 18th Conference of the European Chapter of the Association for Computational Linguistics (EACL 2024)',
    year: '2024',
    link: 'https://aclanthology.org/2024.findings-eacl.2/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title: 'See, Caption, Cluster: Large-Scale Image Analysis using Captioning and Topic Modeling',
    author:
      'Kyeongpil Kang, <strong>Kyohoon Jin</strong>, Soojin Jang, Jaegul Choo and Youngbin Kim',
    journal: 'Expert Systems with Applications (ESWA) Vol. 237, 2024',
    year: '2024',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0957417423018936',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title:
      'Development of Robust Detector Using The Weather Deep Generative Model For Outdoor Monitoring System',
    author:
      '<strong>Kyohoon Jin</strong>, Kyungsu Kang, Baekkyun Shin, Junehyoung Kwon, Soojin Jang, Youngbin Kim and Hanguk Ryu',
    journal: 'Expert Systems with Applications (ESWA) Vol. 234, 2023',
    year: '2023',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0957417423014860',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title:
      'Time-Enhanced Recommendations: Capturing Dynamic User Preferences through Time-aware Reviews',
    author:
      'Yeonghwa Kim, Jooweon Choi, Jungmin Yun, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: '2023 International Conference On Consumer Electronics Asia (ICCE-Asia 2023)',
    year: '2023',
    link: 'https://ieeexplore.ieee.org/xpl/conhome/10326218/proceeding',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="International Pub Icon 5" />,
  },
  {
    title: 'SoftEDA: Rethinking Rule-Based Data Augmentation with Soft Labels',
    author: 'Juhwan Choi, <strong>Kyohoon Jin</strong>, Junho Lee, Sangmin Song and Youngbin Kim',
    journal:
      'The 11th International Conference on Learning Representations (ICLR 2023): Tinypapers',
    year: '2023',
    link: 'https://arxiv.org/abs/2402.05591',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRYtXESJvdP4IruMuTR2dJzSB95nix8pcojRz3EzGPYu8kbfM3mYP11NzgHkZoVwaMVQzM&usqp=CAU"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title:
      'Weakly Supervised Semantic Segmentation via Graph Recalibration with Scaling Weight Unit',
    author: 'Soojin Jang, Junehyoung Kwon, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'Engineering Applications of Artificial Intelligence (EAAI) Vol. 119, 2023',
    year: '2023',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0952197622006960',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title: 'TopAttn: Focusing on Core Tokens With Token Pruned Self-Attention',
    author: 'Jungmin Yun, Sangmin Song, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: '2023 International Conference on Electronics, Information, and Communication (ICEIC)',
    year: '2023',
    link: 'https://ieeexplore.ieee.org/xpl/conhome/10049840/proceeding',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="International Pub Icon 5" />,
  },
  {
    title: 'A Fair Comparison of PLM Based Mathematical Approach for Solving Math Word Problems',
    author: 'Sangmin Song, Jungmin Yun, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: '2023 International Conference on Electronics, Information, and Communication (ICEIC)',
    year: '2023',
    link: 'https://ieeexplore.ieee.org/xpl/conhome/10049840/proceeding',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="International Pub Icon 5" />,
  },
  {
    title: 'Game Effect Sprite Generation with Minimal Data via Conditional GAN',
    author: 'Jaewon Kim, <strong>Kyohoon Jin</strong>, Soojin Jang, Shinjin Kang and Youngbin Kim',
    journal: 'Expert Systems with Applications (ESWA) Vol. 211, 2023',
    year: '2023',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0957417422015767',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title:
      'Saliency Guided Data Augmentation Strategy for Maximally Utilizing an Object’s Visual Information',
    author:
      'Junhyeok An, Soojin Jang, Junehyoung Kwon, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'PLoS ONE, Vol. 17, No. 10, 2022',
    year: '2022',
    link: 'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0274767',
    icon: (
      <IconPlaceholder
        src="https://www.stm-publishing.com/wp-content/uploads/2020/08/plos.png"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title: 'Generative Data Augmentation via Wasserstein Autoencoder for Text Classification',
    author: '<strong>Kyohoon Jin</strong>, Junho Lee, Juhwan Choi, Soojin Jang and Youngbin Kim',
    journal: '2022 International Conference on ICT Convergence (ICTC 2022)',
    year: '2022',
    link: 'https://ieeexplore.ieee.org/document/9952762',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="IEEE Icon" />,
  },
  {
    title:
      'Application of one-stage instance segmentation with weather conditions in surveillance cameras at construction sites',
    author: 'Kyungsu Kang, Youngwoo Cho, <strong>Kyohoon Jin</strong>, Youngbin Kim and Hanguk Ryu',
    journal: 'Automation in Construction, Vol. 133, 2022',
    year: '2022',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0926580521004854',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title:
      'TrafficBERT: Pre-trained Model with Large-scale Data for Long-range Traffic Flow Forecasting',
    author:
      '<strong>Kyohoon Jin</strong>, Jeonga Wi, Eunju Lee, Shinjin Kang, Sookyun Kim and Youngbin Kim',
    journal: 'Expert Systems with Applications (ESWA) Vol. 186, 2021',
    year: '2021',
    link: 'https://www.sciencedirect.com/science/article/abs/pii/S0957417421011179',
    icon: <IconPlaceholder src="/icons/elsevier.svg" alt="International Pub Icon 5" />,
  },
  {
    title:
      'Restoring and Mining the Records of the Joseon Dynasty via Neural Language Modeling and Machine Translation',
    author:
      'Kyeongpil Kang, <strong>Kyohoon Jin</strong>, Soyoung Yang, Soojin Jang, Jaegul Choo and Youngbin Kim',
    journal:
      'Proceedings of the 2021 Conference of the North American Chapter of the Association for Computational Linguistics: Human Language Technologies (NAACL 2021)',
    year: '2021',
    link: 'https://aclanthology.org/2021.naacl-main.317/',
    icon: (
      <IconPlaceholder
        src="https://pbs.twimg.com/profile_images/1879403450792095744/FcVbAU7d_400x400.jpg"
        alt="International Pub Icon 5"
      />
    ),
  },
  {
    title:
      'Automated Structural Damage Identification Using Data Normalization and 1-Dimensional Convolutional Neural Network',
    author:
      'Jongbin Won, Jongwoong Park, Soojin Jang, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'Applied Sciences, Vol. 11, No. 6, 2021',
    year: '2021',
    link: 'https://www.mdpi.com/2076-3417/11/6/2610',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR4YGTgP9w0RNs1Cr2A_sE268t2zIMnX4Ksaw&s"
        alt="MDPI Icon"
      />
    ),
  },
  {
    title: 'Korean Historical Documents Analysis with Improved Dynamic Word Embedding',
    author: '<strong>Kyohoon Jin</strong>, Jeonga Wi, Kyeongpil Kang and Youngbin Kim',
    journal: 'Applied Sciences, Vol. 10, No. 21, 2020',
    year: '2020',
    link: 'https://www.mdpi.com/2076-3417/10/21/7939',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR4YGTgP9w0RNs1Cr2A_sE268t2zIMnX4Ksaw&s"
        alt="MDPI Icon"
      />
    ),
  },
  {
    title: 'Playtesting in Match 3 Game Using Strategic Plays via Reinforcement Learning',
    author: 'Yuchul Shi, Jaewon Kim, <strong>Kyohoon Jin</strong> and Youngbin Kim',
    journal: 'IEEE Access, Vol. 8, 2020',
    year: '2020',
    link: 'https://ieeexplore.ieee.org/document/9034187',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="IEEE Icon" />,
  },
  {
    title: 'Regional Patch-Based Feature Interpolation Method for Effective Regularization',
    author: 'Soojin Jang, <strong>Kyohoon Jin</strong>, Junhyeok An and Youngbin Kim',
    journal: 'IEEE Access, Vol. 8, 2020',
    year: '2020',
    link: 'https://ieeexplore.ieee.org/document/9000503',
    icon: <IconPlaceholder src="/icons/ieee.svg" alt="IEEE Icon" />,
  },
];

const domesticPublications_ = [
  {
    title: '앙상블 기법을 활용한 NLP의 잘못된 상관관계 감소 통합 접근법',
    author: '<strong>진교훈</strong>, 최주환, 윤정민, 이준호, 장수진, 김영빈',
    journal: '2024년도 한국통신학회 하계종합학술발표회',
    journalEN: '2024 KICS Summer Conference',
    year: '2024',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11905978',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSFCNQR5oS4435RE9Sm6x3yAZdCfnWfHBjdgQ&s"
        alt="KICS Icon"
      />
    ),
  },
  {
    title: 'Con-RAG: 기여도 기반 검색 필요성 분석을 통한 효율적인 검색 증강 생성',
    author: '김경현, 김영화, <strong>진교훈</strong>, 김영빈',
    journal: '2024년도 대한전자공학회 하계학술대회',
    journalEN: 'Summer Annual Conference of IEIE, 2024',
    year: '2024',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11891147',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: '텍스트 분류를 위한 Wasserstein Autoencoder를 활용한 생성적 데이터 증강',
    author: '<strong>진교훈</strong>, 이준호, 최주환, 송상민, 김영빈',
    journal: '2024년도 한국통신학회 동계종합학술발표회',
    journalEN: '2024 KICS Winter Conference',
    year: '2024',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11736999',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSFCNQR5oS4435RE9Sm6x3yAZdCfnWfHBjdgQ&s"
        alt="KICS Icon"
      />
    ),
  },
  {
    title: '시간적 텍스트: 시간 인지 리뷰를 활용한 추천 시스템',
    author: '김영화, 최주원, 윤정민, <strong>진교훈</strong>, 김영빈',
    journal: '2023년도 대한전자공학회 하계학술대회',
    journalEN: 'Summer Annual Conference of IEIE, 2023',
    year: '2023',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11522850',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: '한국어 자소 특화 토큰화 및 평가 지표를 통한 복합된 형태의 한국어 문법 오류 수정',
    author: '유승욱, 윤정민, <strong>진교훈</strong>, 김영빈',
    journal: '2023년도 대한전자공학회 하계학술대회',
    journalEN: 'Summer Annual Conference of IEIE, 2023',
    year: '2023',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11522812',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: '소프트 라벨을 적용한 규칙 기반 텍스트 데이터 증강 기법',
    author: '최주환, <strong>진교훈</strong>, 이준호, 송상민, 김영빈',
    journal: '2023년도 대한전자공학회 하계학술대회',
    journalEN: 'Summer Annual Conference of IEIE, 2023',
    year: '2023',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11522820',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: 'KITE: 한국어 고의 오탈자를 활용한 텍스트 데이터 증강 방법론',
    author: '유승욱, 최주환, 서희재, <strong>진교훈</strong>, 김영빈',
    journal: 'Proceedings of HCI Korea 2023 학술대회',
    journalEN: 'HCI KOREA 2023',
    year: '2023',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11229656',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTB2wvpg-S1F7TfFq5ex-Mu1GHFuxhlDJeX2A&s"
        alt="HCIK Icon"
      />
    ),
  },
  {
    title: '낯선 데이터를 활용한 과잉신뢰 완화 텍스트 증강 기법',
    author: '이준호, 송상민, 최주환, 박주형, <strong>진교훈</strong>, 김영빈',
    journal: 'Proceedings of HCI Korea 2023 학술대회',
    journalEN: 'HCI KOREA 2023',
    year: '2023',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11229641',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTB2wvpg-S1F7TfFq5ex-Mu1GHFuxhlDJeX2A&s"
        alt="HCIK Icon"
      />
    ),
  },
  {
    title:
      'Semantic Preservation and Natural Language Data Augmentation via Variational Autoencoder',
    author: '신유철, <strong>진교훈</strong>, 최주환, 이준호, 장수진, 김영빈',
    journal: 'TECHART: Journal of Arts and Imaging Science Vol.9 No.3, 2023',
    year: '2023',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11152324',
    icon: <IconPlaceholder src="https://i.ibb.co/qwV1jQK/1.png" alt="TechART Icon" />,
  },
  {
    title: '한국 고문서 분석을 위한 시간 정보가 반영된 동적 워드 임베딩 기법',
    author: '<strong>진교훈</strong>, 윤정민, 박재훈, 송상민, 장수진, 김영빈',
    journal: '2022년도 대한전자공학회 하계학술대회',
    year: '2022',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11133104',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: 'Variational Autoencoder를 활용한 의미 보존 자연어 데이터 증강 기법',
    author: '최주환, 이준호, <strong>진교훈</strong>, 장예훈, 김영빈',
    journal: '2022년도 대한전자공학회 하계학술대회',
    year: '2022',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11133108',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: 'Core-token Attention: 토큰 프루닝 기반 셀프 어텐션 경량화 메커니즘',
    author: '윤정민, 이은주, <strong>진교훈</strong>, 장수진, 고벽란, 김영빈',
    journal: '2022년도 대한전자공학회 하계학술대회',
    year: '2022',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11133107',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: '하이브리드 정보 혼합 모듈 기반 주가 등락 예측',
    author: '최주원, 장수진, <strong>진교훈</strong>, 장예훈, 유시용, 김영빈',
    journal: '2022년도 대한전자공학회 하계학술대회',
    year: '2022',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11133105',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: '수학 문장제 해결을 위한 PLM기반 수리적 추론의 필요성에 대한 성능 비교',
    author: '송상민, <strong>진교훈</strong>, 조수진, 이은주, 김영빈',
    journal: '한국정보과학회 2022 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2022 (KCC 2022)',
    year: '2022',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11133105',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
  {
    title: '배당 공정공시와 뉴스 공개에 따른 주식시장의 실시간 반응 연구',
    author: '이인호, 안동환, <strong>진교훈</strong>, 설홍기, 김영빈, 유시용',
    journal: '대한경영학회지 Vol. 35, No. 5, 2022',
    journalEN: 'Korean Journal of Business Administration, Vol. 35, No. 5, 2022',
    year: '2022',
    link: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART002846972',
    icon: (
      <IconPlaceholder
        src="https://kasba.or.kr/society/kasba/homepage/media?key=kasba/content/1646896971_2022.jpg"
        alt="KAABA Icon"
      />
    ),
  },
  {
    title: '한국어 악성 댓글 탐지 시스템 성능 향상을 위한 HLI-BERT 모델 제안',
    author: '강연오, <strong>진교훈</strong>, 강경필, 김영빈',
    journal: '한국정보과학회 2021 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2021 (KCC 2021)',
    year: '2021',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE10582940',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
  {
    title: '고유명사를 활용한 Seed Lexicon 선정방식의 효율적인 다국어 임베딩',
    author: '이준호, <strong>진교훈</strong>, 김영빈',
    journal: '한국정보과학회 2021 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2021 (KCC 2021)',
    year: '2021',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE10582949',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
  {
    title: '한국어 악성 댓글 탐지 성능 향상을 위한 낮은 유사도 기반 Mixup 데이터 증강 방법',
    author: '장수지, <strong>진교훈</strong>, 이은주, 김영빈',
    journal: '한국정보과학회 2021 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2021 (KCC 2021)',
    year: '2021',
    link: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE10582950',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
  {
    title: '세로 합성곱과 시퀀스 정보를 활용한 한국 고문서 문자 인식',
    author: '안준혁, <strong>진교훈</strong>, 위정아, 김신영, 김영빈',
    journal: '한국정보과학회 2020 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2020 (KCC 2020)',
    year: '2020',
    link: 'https://www.dbpia.co.kr/Journal/articleDetail?nodeId=NODE09874440',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
  {
    title: '신경망과 비음수 행렬 분해 기반 대규모 이미지 데이터셋 군집화 기법',
    author: '장수진, <strong>진교훈</strong>, 강경필, 김영빈',
    journal: '제29회 신호처리합동학술대회',
    year: '2019',
    link: 'https://www.dbpia.co.kr/',
    icon: (
      <IconPlaceholder
        src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSuWOjObRCdkIh_a0uZmOqhRSrDme_QSi66zQ&s"
        alt="IEIE Icon"
      />
    ),
  },
  {
    title: '텍스트 마이닝을 활용한 조선 왕위 교체 전후 시대 상황 분석',
    author: '조윤성, 강경필, <strong>진교훈</strong>, 김영빈',
    journal: '한국정보과학회 2019 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2019 (KCC 2019)',
    year: '2019',
    link: 'https://www.dbpia.co.kr/Journal/articleDetail?nodeId=NODE08763660',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
  {
    title: '통계적 구문분석과 Attention기반 심층 신경망을 통한 조선왕조실록 기계번역',
    author: '<strong>진교훈</strong>, 강경필, 조윤성, 김영빈',
    journal: '한국정보과학회 2019 한국컴퓨터종합학술대회',
    journalEN: 'Korea Computer Congress 2019 (KCC 2019)',
    year: '2019',
    link: 'https://www.dbpia.co.kr/Journal/articleDetail?nodeId=NODE08763306',
    icon: (
      <IconPlaceholder
        src="https://yt3.googleusercontent.com/YjhBZTnB0bl_don90kKbgAPFhg0HcZrOG1CClIB4ANUY6X3pPwoQYI4CY3-0nRhVeMY4MCBRrQ=s900-c-k-c0x00ffffff-no-rj"
        alt="KCC Icon"
      />
    ),
  },
];

export {internationalPublications_, domesticPublications_, IconPlaceholder};
