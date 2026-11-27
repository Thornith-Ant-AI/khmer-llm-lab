import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  GitFork,
  Layers,
  AlertCircle,
  CheckCircle2,
  Code2,
  MousePointerClick,
  RotateCcw
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

export type LinguisticCategory =
  | 'root'
  | 'scriptio'
  | 'coeng'
  | 'diacritic'
  | 'hygiene';

export interface LinguisticGraphNodeData {
  id: string;
  category: LinguisticCategory;
  nameEn: string;
  nameKm: string;
  shortLabelEn: string;
  shortLabelKm: string;
  unicodeRange: string;
  exampleKhmer: string;
  codepointBreakdown: string;
  westernTokensPerUnit: number;
  khmerSpmTokensPerUnit: number;
  compressionGain: string;
  westernBehaviorEn: string;
  westernBehaviorKm: string;
  khmerSpmBehaviorEn: string;
  khmerSpmBehaviorKm: string;
  children?: LinguisticGraphNodeData[];
}

const KHMER_LINGUISTICS_TREE: LinguisticGraphNodeData = {
  id: 'khmer-unicode-root',
  category: 'root',
  nameEn: 'Khmer Unicode Orthography',
  nameKm: 'អក្ខរាវិរុទ្ធយូនីកូដខ្មែរ',
  shortLabelEn: 'Khmer Script (U+1780)',
  shortLabelKm: 'អក្សរខ្មែរ (U+1780)',
  unicodeRange: 'U+1780 – U+17FF',
  exampleKhmer: 'ព្រះរាជាណាចក្រកម្ពុជា',
  codepointBreakdown: '11 Consonants · 3 Coengs · 5 Vowels · 1 Diacritic',
  westernTokensPerUnit: 27,
  khmerSpmTokensPerUnit: 5,
  compressionGain: '5.4×',
  westernBehaviorEn:
    'Splits every 3-byte UTF-8 Khmer character into fragmented byte fallback tokens (<0xE1><0x9E>...), inflating sequence length and breaking attention heads across syllables.',
  westernBehaviorKm:
    'បំបែកតួអក្សរខ្មែរ 3-byte UTF-8 នីមួយៗទៅជាបំណែកបៃឆៅជាច្រើន ដែលបង្កើនប្រវែងលំដាប់ថូខិន និងធ្វើឱ្យបាត់បង់អត្ថន័យព្យាង្គ។',
  khmerSpmBehaviorEn:
    'Custom 32k SentencePiece BPE trained on NFC-normalized Khmer corpora encodes whole morphological roots and frequent compounds in 1–2 subword tokens.',
  khmerSpmBehaviorKm:
    'SentencePiece BPE 32k ដែលបង្វឹកលើអត្ថបទខ្មែរ NFC បំប្លែងពាក្យ និងឫសពាក្យពេញទៅជា ១–២ ថូខិនប៉ុណ្ណោះ។',
  children: [
    {
      id: 'scriptio-continua',
      category: 'scriptio',
      nameEn: 'Scriptio Continua (No Word Spaces)',
      nameKm: 'សំណេរជាប់គ្នា (គ្មានដកឃ្លាពាក្យ)',
      shortLabelEn: 'Scriptio Continua',
      shortLabelKm: 'សំណេរជាប់គ្នា',
      unicodeRange: 'Phrase-level flow',
      exampleKhmer: 'ការអភិវឌ្ឍបញ្ញាសិប្បនិម្មិត',
      codepointBreakdown: '26 chars · 0 ASCII spaces · 4 lexical words',
      westernTokensPerUnit: 34,
      khmerSpmTokensPerUnit: 7,
      compressionGain: '4.9×',
      westernBehaviorEn:
        'Without whitespace pre-tokenization boundaries, standard BPE regex splitters treat entire Khmer clauses as single giant chunks and fall back to raw UTF-8 bytes.',
      westernBehaviorKm:
        'ដោយគ្មានដកឃ្លារវាងពាក្យ ក្បួនបំបែក Regex របស់ BPE ស្តង់ដារចាត់ទុកឃ្លាខ្មែរទាំងមូលជាប្លុកតែមួយ ហើយបង្ខំឱ្យបំបែកជាបៃឆៅ។',
      khmerSpmBehaviorEn:
        'Unigram/BPE trained directly on continuous sentences discovers high-frequency multi-syllable Khmer words without requiring pre-tokenized spaces.',
      khmerSpmBehaviorKm:
        'SentencePiece បង្វឹកផ្ទាល់លើប្រយោគជាប់គ្នា អាចរកឃើញពាក្យខ្មែរច្រើនព្យាង្គដោយស្វ័យប្រវត្តិ មិនចាំបាច់ពឹងផ្អែកលើដកឃ្លាទេ។',
      children: [
        {
          id: 'zwsp-boundary',
          category: 'scriptio',
          nameEn: 'Zero-Width Space (ZWSP)',
          nameKm: 'ចន្លោះទទឹងសូន្យ (ZWSP)',
          shortLabelEn: 'ZWSP (U+200B)',
          shortLabelKm: 'ZWSP (U+200B)',
          unicodeRange: 'U+200B',
          exampleKhmer: 'ភាសា\u200Bខ្មែរ',
          codepointBreakdown: 'U+1797 U+17B6 U+179F U+17B6 [U+200B] U+1781...',
          westernTokensPerUnit: 13,
          khmerSpmTokensPerUnit: 2,
          compressionGain: '6.5×',
          westernBehaviorEn:
            'Invisible U+200B characters emit standalone control tokens and split identical words into incompatible token IDs depending on author typing habits.',
          westernBehaviorKm:
            'តួអក្សរមើលមិនឃើញ U+200B បង្កើតថូខិនដាច់ដោយឡែក និងធ្វើឱ្យពាក្យដូចគ្នាមានលេខកូដថូខិនខុសគ្នាអាស្រ័យលើអ្នកវាយអត្ថបទ។',
          khmerSpmBehaviorEn:
            'Normalizer strips inconsistent U+200B during preprocessing (or maps deterministically), keeping embeddings unified for identical Khmer words.',
          khmerSpmBehaviorKm:
            'ដំណាក់កាលរៀបចំទិន្នន័យសម្អាត U+200B ដែលមិនស៊ីសង្វាក់គ្នាចេញ ដើម្បីរក្សាភាពឯកភាពនៃថូខិនពាក្យដូចគ្នា។',
        },
        {
          id: 'clause-delimiters',
          category: 'scriptio',
          nameEn: 'Khmer Clause Delimiters',
          nameKm: 'ខណ្ឌ និងសញ្ញាបញ្ចប់ល្បះ',
          shortLabelEn: 'Delimiters (។ / ៕)',
          shortLabelKm: 'សញ្ញាខណ្ឌ (។ / ៕)',
          unicodeRange: 'U+17D4 – U+17D6',
          exampleKhmer: 'ចប់សេចក្តី។',
          codepointBreakdown: 'U+17D4 (Khan) · U+17D5 (Bariyoosan)',
          westernTokensPerUnit: 14,
          khmerSpmTokensPerUnit: 3,
          compressionGain: '4.7×',
          westernBehaviorEn:
            'Because Khmer spaces denote phrase pauses rather than words and ។ ends whole paragraphs, chunking heuristics misalign sentence boundaries.',
          westernBehaviorKm:
            'ដោយសារដកឃ្លាខ្មែរសម្រាប់ផ្អាកឃ្លា និងសញ្ញា «។» បញ្ចប់កថាខណ្ឌទាំងមូល កម្មវិធីកាត់ប្រយោគបស្ចិមប្រទេសងាយកាត់ខុសព្រំដែន។',
          khmerSpmBehaviorEn:
            'SentencePiece splits explicitly on ។ / ៕ and ASCII spaces while keeping multi-word phrases intact inside the 32k merge table.',
          khmerSpmBehaviorKm:
            'SentencePiece កំណត់ព្រំដែននៅត្រង់ ។ / ៕ និងដកឃ្លា ខណៈរក្សាកន្សោមពាក្យខ្មែរឱ្យនៅរួមគ្នាបានយ៉ាងល្អ។',
        },
      ],
    },
    {
      id: 'coeng-subconsonants',
      category: 'coeng',
      nameEn: 'Sub-Consonants (Coeng Stack)',
      nameKm: 'ជើងព្យញ្ជនៈ (Coeng Cluster)',
      shortLabelEn: 'Sub-Consonants (Coeng)',
      shortLabelKm: 'ជើងព្យញ្ជនៈ (Coeng)',
      unicodeRange: 'U+17D2 + Consonant',
      exampleKhmer: 'ស្រុកខ្មែរ',
      codepointBreakdown: 'ស + ្(U+17D2) + រ + ុ + ក · ខ + ្ + ម + ែ + រ',
      westernTokensPerUnit: 16,
      khmerSpmTokensPerUnit: 3,
      compressionGain: '5.3×',
      westernBehaviorEn:
        'Treats the invisible U+17D2 Coeng signifier as an arbitrary byte sequence, severing the base consonant from its subscript consonant across separate tokens.',
      westernBehaviorKm:
        'ចាត់ទុកសញ្ញាជើង U+17D2 ជាបៃដាច់ដោយឡែក ដែលកាត់ផ្តាច់ព្យញ្ជនៈគោលចេញពីជើងព្យញ្ជនៈខាងក្រោមទៅជាថូខិនផ្សេងគ្នា។',
      khmerSpmBehaviorEn:
        'Promotes all 33 frequent Coeng pairs (ក្រ, ប្រ, ស្រ, ខ្ម, ស្ដ) into atomic subword merges, preserving syllabic onset phonology in a single token.',
      khmerSpmBehaviorKm:
        'បញ្ចូលបន្សំជើងព្យញ្ជនៈពេញនិយម (ក្រ, ប្រ, ស្រ, ខ្ម, ស្ដ) ជាថូខិនតែមួយ ដើម្បីរក្សាសូរសព្ទ និងទម្រង់ព្យាង្គពេញលេញ។',
      children: [
        {
          id: 'coeng-signifier',
          category: 'coeng',
          nameEn: 'Virama / Coeng Joiner (U+17D2)',
          nameKm: 'សញ្ញាជើងព្យញ្ជនៈ (U+17D2)',
          shortLabelEn: 'Coeng U+17D2',
          shortLabelKm: 'ជើង U+17D2',
          unicodeRange: 'U+17D2',
          exampleKhmer: 'ត្រី (ត + ្ + រ + ី)',
          codepointBreakdown: 'U+178F + U+17D2 + U+179A + U+17B8',
          westernTokensPerUnit: 7,
          khmerSpmTokensPerUnit: 1,
          compressionGain: '7.0×',
          westernBehaviorEn:
            'U+17D2 itself consumes 2–3 byte tokens in LLaMA-style models, wasting up to 25% of token budget solely on invisible stacking markers.',
          westernBehaviorKm:
            'សញ្ញា U+17D2 តែមួយឯងស៊ីអស់ ២–៣ ថូខិនក្នុងម៉ូដែល LLaMA ដែលខ្ជះខ្ជាយថវិកាថូខិនរហូតដល់ ២៥% លើសញ្ញាភ្ជាប់មើលមិនឃើញ។',
          khmerSpmBehaviorEn:
            'Never emits bare U+17D2 as a standalone token unless encountering synthetic corrupt text; always bound tightly inside Consonant+Coeng merges.',
          khmerSpmBehaviorKm:
            'មិនបំបែក U+17D2 ឱ្យនៅទោលឡើយ លើកលែងតែអត្ថបទខូចលំដាប់ ដោយតែងតែភ្ជាប់ជាប់ក្នុងថូខិនព្យាង្គ។',
        },
        {
          id: 'pali-stacked-roots',
          category: 'coeng',
          nameEn: 'Double-Coeng Pali/Sanskrit Stems',
          nameKm: 'ពាក្យបាលី-សំស្ក្រឹតជើងត្រួត',
          shortLabelEn: 'Pali Double-Coeng',
          shortLabelKm: 'បាលីជើងត្រួត',
          unicodeRange: 'C + ្ + C + ្ + C',
          exampleKhmer: 'សង្គ្រាម / សាស្ត្រាចារ្យ',
          codepointBreakdown: 'គ + ្(U+17D2) + រ + ា + ម',
          westernTokensPerUnit: 18,
          khmerSpmTokensPerUnit: 3,
          compressionGain: '6.0×',
          westernBehaviorEn:
            'Double-stacked clusters (ង្គ្រ, ស្ដ្រ, ន្ត្រ) shatter into 10+ byte pieces, severely degrading legal, royal, and academic comprehension.',
          westernBehaviorKm:
            'ចង្កោមជើងត្រួតពីរជាន់ (ង្គ្រ, ស្ដ្រ, ន្ត្រ) បែកខ្ញែកជាបៃជាង ១០ កំណាត់ ធ្វើឱ្យម៉ូដែលយល់ច្រឡំលើអត្ថបទច្បាប់ និងបច្ចេកទេស។',
          khmerSpmBehaviorEn:
            'Tier-1 Buddhist Institute & legal pretraining enriches vocabulary merges with frequent Sanskrit/Pali stems, yielding 1–2 tokens per root.',
          khmerSpmBehaviorKm:
            'ទិន្នន័យកម្រិត ១ (ពុទ្ធសាសនបណ្ឌិត្យ និងច្បាប់) ជួយឱ្យ SentencePiece ចងចាំឫសពាក្យបាលី-សំស្ក្រឹតជា ១–២ ថូខិន។',
        },
      ],
    },
    {
      id: 'vowel-diacritics',
      category: 'diacritic',
      nameEn: 'Dependent Vowels & Diacritics',
      nameKm: 'ស្រៈនិស្ស័យ និងវណ្ណយុត្ត',
      shortLabelEn: 'Vowels & Diacritics',
      shortLabelKm: 'ស្រៈ និងវណ្ណយុត្ត',
      unicodeRange: 'U+17B6 – U+17D1',
      exampleKhmer: 'សួស្តី / ផ្ទះ / ខ្ញុំ',
      codepointBreakdown: 'Pre/Post/Above/Below/Split Dependent Marks',
      westernTokensPerUnit: 11,
      khmerSpmTokensPerUnit: 2,
      compressionGain: '5.5×',
      westernBehaviorEn:
        'Dependent vowels cannot stand phonetically alone, yet byte BPE isolates vowel marks into separate token embeddings detached from their onset consonant.',
      westernBehaviorKm:
        'ស្រៈនិស្ស័យមិនអាចឈរឯករាជ្យបានទេ ប៉ុន្តែ Byte BPE បំបែកស្រៈចេញពីព្យញ្ជនៈដើមទៅជាថូខិនដាច់ដោយឡែក។',
      khmerSpmBehaviorEn:
        'Merges Consonant+(Coeng)+Vowel units into unified syllabic tokens while keeping byte_fallback=true for rare combinations.',
      khmerSpmBehaviorKm:
        'រួមបញ្ចូល ព្យញ្ជនៈ+(ជើង)+ស្រៈ ទៅជាថូខិនព្យាង្គតែមួយ ដោយរក្សា byte_fallback=true សម្រាប់បន្សំកម្រ។',
      children: [
        {
          id: 'split-vowels',
          category: 'diacritic',
          nameEn: 'Split & Surrounding Vowels',
          nameKm: 'ស្រៈព័ទ្ធជុំវិញ និងស្រៈផ្សំ',
          shortLabelEn: 'Split Vowels (េ-ា / េ-ៀ)',
          shortLabelKm: 'ស្រៈផ្សំ (េ-ា / េ-ៀ)',
          unicodeRange: 'U+17BE – U+17C5',
          exampleKhmer: 'ចៅហ្វាយ / សៀវភៅ',
          codepointBreakdown: 'Logical order: C + SplitVowel (U+17C0/U+17C4)',
          westernTokensPerUnit: 13,
          khmerSpmTokensPerUnit: 2,
          compressionGain: '6.5×',
          westernBehaviorEn:
            'Single visual split vowels (េា, េៀ, ៅ) occupy 3 UTF-8 bytes each; confused with decomposed sequences (េ + ា) when corpora lack normalization.',
          westernBehaviorKm:
            'ស្រៈផ្សំតែមួយតួ (េា, េៀ, ៅ) ប្រើ 3 UTF-8 bytes ហើយងាយច្រឡំជាមួយទម្រង់បំបែក (េ + ា) ប្រសិនបើគ្មានការធ្វើស្តង់ដារូបនីយកម្ម។',
          khmerSpmBehaviorEn:
            'Canonical Khmer normalizer unifies decomposed E+AA pairs into single codepoints (U+17C4) before SentencePiece training.',
          khmerSpmBehaviorKm:
            'ឧបករណ៍សម្អាតអក្សរបង្រួមស្រៈបំបែក (េ+ា) ទៅជាកូដតែមួយ (U+17C4) មុនពេលបង្វឹក SentencePiece។',
        },
        {
          id: 'register-shifters',
          category: 'diacritic',
          nameEn: 'Register Shifters & Tone Signs',
          nameKm: 'សញ្ញាប្តូរសំឡេង និងវណ្ណយុត្ត',
          shortLabelEn: 'Diacritics (៉ / ៊ / ំ / ះ)',
          shortLabelKm: 'វណ្ណយុត្ត (៉ / ៊ / ំ / ះ)',
          unicodeRange: 'U+17C6 – U+17D1',
          exampleKhmer: 'ប៉ុន្តែ / ទាំងអស់ / ផ្ទះ',
          codepointBreakdown: 'U+17C9 (Muusikatoan) · U+17CA (Triisap) · U+17C6',
          westernTokensPerUnit: 12,
          khmerSpmTokensPerUnit: 2,
          compressionGain: '6.0×',
          westernBehaviorEn:
            'Drops or misattaches Muusikatoan (៉) and Triisap (៊) across byte splits, altering consonant series (អ vs អ៊) and lexical meaning.',
          westernBehaviorKm:
            'កាត់ផ្តាច់សញ្ញាមូសិកទន្ត (៉) និងត្រីស័ព្ទ (៊) ចេញពីព្យញ្ជនៈ ដែលធ្វើឱ្យផ្លាស់ប្តូរសូរសំឡេងពួក (អ ធៀប អ៊) និងអត្ថន័យពាក្យ។',
          khmerSpmBehaviorEn:
            'Captures high-frequency register-shifted syllables (ប៉ុ, ស៊ូ, ហ៊ាន, ទាំង, ផ្ទះ) directly in vocabulary merges.',
          khmerSpmBehaviorKm:
            'ចាប់យកព្យាង្គដែលមានសញ្ញាប្តូរសំឡេងពេញនិយម (ប៉ុ, ស៊ូ, ហ៊ាន, ទាំង, ផ្ទះ) ចូលក្នុងវាក្យសព្ទដោយផ្ទាល់។',
        },
      ],
    },
    {
      id: 'unicode-hygiene',
      category: 'hygiene',
      nameEn: 'Legacy & Encoding Hygiene',
      nameKm: 'អនាម័យកូដ និងពុម្ពអក្សរចាស់',
      shortLabelEn: 'Encoding Hygiene',
      shortLabelKm: 'អនាម័យយូនីកូដ',
      unicodeRange: 'Pre-Tokenization Filter',
      exampleKhmer: 'kñúM (Limon) → ខ្ញុំ (Unicode)',
      codepointBreakdown: 'ASCII Remapping vs U+1781 U+17D2 U+1789 U+17BB U+17C6',
      westernTokensPerUnit: 9,
      khmerSpmTokensPerUnit: 1,
      compressionGain: '9.0×',
      westernBehaviorEn:
        'Multilingual crawls mix Limon/ABC legacy ASCII gibberish with real Unicode Khmer, polluting embeddings with corrupt Latin character alignments.',
      westernBehaviorKm:
        'ទិន្នន័យវេបចម្រុះលាយឡំអក្សរ Limon/ABC ASCII ជាមួយយូនីកូដពិត ដែលបំពុលលំហវ៉ិចទ័ររបស់ម៉ូដែល។',
      khmerSpmBehaviorEn:
        'Corpus pipeline converts or filters legacy Limon strings and repairs inverted Vowel+Coeng typing sequences before tokenizer training.',
      khmerSpmBehaviorKm:
        'ប្រព័ន្ធសម្អាតច្រោះឬបំប្លែងពុម្ពអក្សរ Limon និងកែលម្អលំដាប់ ស្រៈ+ជើង ដែលវាយខុស មុនពេលបង្វឹកថូខិនណាយស័រ។',
    },
  ],
};

const CATEGORY_COLORS: Record<
  LinguisticCategory,
  { stroke: string; fill: string; badge: string; labelEn: string; labelKm: string }
> = {
  root: {
    stroke: '#f59e0b',
    fill: '#451a03',
    badge: 'text-amber-300',
    labelEn: 'Root Orthography',
    labelKm: 'ឫសអក្ខរាវិរុទ្ធ',
  },
  scriptio: {
    stroke: '#38bdf8',
    fill: '#082f49',
    badge: 'text-sky-300',
    labelEn: 'Scriptio Continua',
    labelKm: 'សំណេរជាប់គ្នា',
  },
  coeng: {
    stroke: '#34d399',
    fill: '#064e3b',
    badge: 'text-emerald-300',
    labelEn: 'Coeng Sub-Consonants',
    labelKm: 'ជើងព្យញ្ជនៈ (Coeng)',
  },
  diacritic: {
    stroke: '#a78bfa',
    fill: '#2e1065',
    badge: 'text-violet-300',
    labelEn: 'Vowels & Diacritics',
    labelKm: 'ស្រៈ និងវណ្ណយុត្ត',
  },
  hygiene: {
    stroke: '#fb7185',
    fill: '#4c0519',
    badge: 'text-rose-300',
    labelEn: 'Unicode Hygiene',
    labelKm: 'អនាម័យយូនីកូដ',
  },
};

function flattenTree(node: LinguisticGraphNodeData): LinguisticGraphNodeData[] {
  const list: LinguisticGraphNodeData[] = [node];
  if (node.children) {
    for (const child of node.children) {
      list.push(...flattenTree(child));
    }
  }
  return list;
}

export const KhmerLinguisticsKnowledgeGraph: React.FC = () => {
  const { isKm, tr } = useLanguage();
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<'all' | LinguisticCategory>('all');
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal');
  const [pinnedNodeId, setPinnedNodeId] = useState<string>('coeng-subconsonants');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const allNodes = useMemo(() => flattenTree(KHMER_LINGUISTICS_TREE), []);
  const activeNodeId = hoveredNodeId ?? pinnedNodeId;
  const activeNode = useMemo(
    () => allNodes.find((n) => n.id === activeNodeId) || KHMER_LINGUISTICS_TREE,
    [allNodes, activeNodeId]
  );

  // Compute ancestor IDs of activeNode to highlight lineage path in D3
  const activeLineageIds = useMemo(() => {
    const ids = new Set<string>();
    const root = d3.hierarchy(KHMER_LINGUISTICS_TREE);
    const match = root.descendants().find((d) => d.data.id === activeNode.id);
    if (match) {
      match.ancestors().forEach((a) => ids.add(a.data.id));
    }
    return ids;
  }, [activeNode.id]);

  // Render D3 Hierarchical Tree
  useEffect(() => {
    if (!svgRef.current) return;

    const width = 920;
    const height = orientation === 'horizontal' ? 500 : 540;
    const margin =
      orientation === 'horizontal'
        ? { top: 28, right: 165, bottom: 28, left: 145 }
        : { top: 44, right: 48, bottom: 52, left: 48 };

    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('preserveAspectRatio', 'xMidYMid meet');

    const root = d3.hierarchy(KHMER_LINGUISTICS_TREE);
    const treeLayout = d3
      .tree<LinguisticGraphNodeData>()
      .size(orientation === 'horizontal' ? [innerHeight, innerWidth] : [innerWidth, innerHeight])
      .separation((a, b) => (a.parent === b.parent ? 1.15 : 1.4));

    const laidOutRoot = treeLayout(root);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const getX = (d: d3.HierarchyPointNode<LinguisticGraphNodeData>) =>
      orientation === 'horizontal' ? d.y : d.x;
    const getY = (d: d3.HierarchyPointNode<LinguisticGraphNodeData>) =>
      orientation === 'horizontal' ? d.x : d.y;

    const isNodeVisible = (d: LinguisticGraphNodeData) =>
      categoryFilter === 'all' || d.category === 'root' || d.category === categoryFilter;

    // 1. Links (Curved cubic Bézier hierarchy edges)
    const linkGenerator =
      orientation === 'horizontal'
        ? d3
            .linkHorizontal<
              d3.HierarchyPointLink<LinguisticGraphNodeData>,
              d3.HierarchyPointNode<LinguisticGraphNodeData>
            >()
            .x((d) => d.y)
            .y((d) => d.x)
        : d3
            .linkVertical<
              d3.HierarchyPointLink<LinguisticGraphNodeData>,
              d3.HierarchyPointNode<LinguisticGraphNodeData>
            >()
            .x((d) => d.x)
            .y((d) => d.y);

    g.append('g')
      .attr('fill', 'none')
      .selectAll('path')
      .data(laidOutRoot.links())
      .join('path')
      .attr('d', (d) => linkGenerator(d) || '')
      .attr('stroke', (d) => {
        const targetCat = d.target.data.category;
        const onLineage =
          activeLineageIds.has(d.source.data.id) && activeLineageIds.has(d.target.data.id);
        return onLineage ? CATEGORY_COLORS[targetCat].stroke : '#334155';
      })
      .attr('stroke-width', (d) => {
        const onLineage =
          activeLineageIds.has(d.source.data.id) && activeLineageIds.has(d.target.data.id);
        return onLineage ? 2.5 : 1.4;
      })
      .attr('stroke-opacity', (d) => {
        if (!isNodeVisible(d.target.data)) return 0.14;
        const onLineage =
          activeLineageIds.has(d.source.data.id) && activeLineageIds.has(d.target.data.id);
        return onLineage ? 0.95 : 0.55;
      });

    // 2. Nodes
    const nodeGroup = g
      .append('g')
      .selectAll('g')
      .data(laidOutRoot.descendants())
      .join('g')
      .attr('transform', (d) => `translate(${getX(d)},${getY(d)})`)
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', (d) => (isKm ? d.data.nameKm : d.data.nameEn))
      .style('cursor', 'pointer')
      .style('opacity', (d) => (isNodeVisible(d.data) ? 1 : 0.24))
      .on('mouseenter', (_event, d) => {
        setHoveredNodeId(d.data.id);
      })
      .on('mouseleave', () => {
        setHoveredNodeId(null);
      })
      .on('focus', (_event, d) => {
        setHoveredNodeId(d.data.id);
      })
      .on('blur', () => {
        setHoveredNodeId(null);
      })
      .on('click', (_event, d) => {
        setPinnedNodeId(d.data.id);
      })
      .on('keydown', (event: KeyboardEvent, d) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setPinnedNodeId(d.data.id);
        }
      });

    // Outer halo ring on active/hovered node
    nodeGroup
      .filter((d) => d.data.id === activeNode.id)
      .append('circle')
      .attr('r', 17)
      .attr('fill', 'none')
      .attr('stroke', (d) => CATEGORY_COLORS[d.data.category].stroke)
      .attr('stroke-width', 1.75)
      .attr('stroke-opacity', 0.65);

    // Core node circle
    nodeGroup
      .append('circle')
      .attr('r', (d) => (d.depth === 0 ? 11.5 : d.depth === 1 ? 9.5 : 8))
      .attr('fill', (d) => CATEGORY_COLORS[d.data.category].fill)
      .attr('stroke', (d) => CATEGORY_COLORS[d.data.category].stroke)
      .attr('stroke-width', (d) => (d.data.id === activeNode.id ? 2.8 : 1.8));

    // Compression ratio label inside or adjacent to node
    nodeGroup
      .append('text')
      .attr('x', (d) => {
        if (orientation === 'vertical') return 0;
        if (d.depth === 0) return -16;
        return d.children ? -15 : 14;
      })
      .attr('y', (d) => {
        if (orientation === 'horizontal') return -4;
        return d.depth === 0 ? -18 : d.children ? -15 : 20;
      })
      .attr('text-anchor', (d) => {
        if (orientation === 'vertical') return 'middle';
        if (d.depth === 0 || d.children) return 'end';
        return 'start';
      })
      .attr('fill', (d) =>
        d.data.id === activeNode.id ? '#ffffff' : '#e2e8f0'
      )
      .attr('font-size', (d) => (d.depth === 0 ? '12px' : '11px'))
      .attr('font-weight', (d) => (d.data.id === activeNode.id ? '700' : '600'))
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'Plus Jakarta Sans, sans-serif')
      .text((d) => (isKm ? d.data.shortLabelKm : d.data.shortLabelEn));

    // Secondary tokenizer compression & codepoint subtitle under label
    nodeGroup
      .append('text')
      .attr('x', (d) => {
        if (orientation === 'vertical') return 0;
        if (d.depth === 0) return -16;
        return d.children ? -15 : 14;
      })
      .attr('y', (d) => {
        if (orientation === 'horizontal') return 11;
        return d.depth === 0 ? -5 : d.children ? -2 : 33;
      })
      .attr('text-anchor', (d) => {
        if (orientation === 'vertical') return 'middle';
        if (d.depth === 0 || d.children) return 'end';
        return 'start';
      })
      .attr('fill', (d) => CATEGORY_COLORS[d.data.category].stroke)
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        (d) =>
          `${d.data.westernTokensPerUnit}→${d.data.khmerSpmTokensPerUnit} tok (${d.data.compressionGain})`
      );
  }, [activeLineageIds, activeNode.id, categoryFilter, isKm, orientation]);

  const activePalette = CATEGORY_COLORS[activeNode.category];

  return (
    <section className="p-5 sm:p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400 font-mono">
            <GitFork className="w-4 h-4 shrink-0" />
            <span>
              {tr('Khmer Linguistics Knowledge Graph', 'ក្រាហ្វចំណេះដឹងភាសាវិទ្យាខ្មែរ')}
            </span>
          </div>
          <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Orthographic Hierarchy & SentencePiece Tokenizer Behavior Map',
              'ឋានានុក្រមអក្ខរាវិរុទ្ធខ្មែរ និងឥរិយាបថថូខិនណាយស័រ SentencePiece'
            )}
          </h3>
          <p className={`text-xs text-slate-400 max-w-3xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Hover any node to inspect how scriptio continua, Coeng sub-consonants, dependent vowels, and encoding quirks affect byte-fallback vs. Khmer SentencePiece tokenization. Click a node to pin it.',
              'ដាក់ទស្សន៍ទ្រនិចលើថ្នាំងនីមួយៗ ដើម្បីមើលឥទ្ធិពលនៃសំណេរជាប់គ្នា ជើងព្យញ្ជនៈ ស្រៈនិស្ស័យ និងអនាម័យកូដលើការបំបែកថូខិន។ ចុចដើម្បីខ្ទាស់ព័ត៌មាន។'
            )}
          </p>
        </div>

        {/* Orientation Toggle & Reset */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-1 rounded-lg bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setOrientation('horizontal')}
              className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                orientation === 'horizontal'
                  ? 'bg-amber-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Left → Right', 'ឆ្វេង → ស្តាំ')}
            </button>
            <button
              type="button"
              onClick={() => setOrientation('vertical')}
              className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                orientation === 'vertical'
                  ? 'bg-amber-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Top → Down', 'លើ → ក្រោម')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setCategoryFilter('all');
              setPinnedNodeId('coeng-subconsonants');
              setHoveredNodeId(null);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 hover:text-white hover:border-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{tr('Reset', 'កំណត់ឡើងវិញ')}</span>
          </button>
        </div>
      </div>

      {/* Category Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'all', labelEn: 'All Orthography Branches', labelKm: 'គ្រប់សាខាទាំងអស់' },
            { id: 'scriptio', labelEn: 'Scriptio Continua', labelKm: 'សំណេរជាប់គ្នា' },
            { id: 'coeng', labelEn: 'Coeng Sub-Consonants', labelKm: 'ជើងព្យញ្ជនៈ' },
            { id: 'diacritic', labelEn: 'Vowels & Diacritics', labelKm: 'ស្រៈ និងវណ្ណយុត្ត' },
            { id: 'hygiene', labelEn: 'Encoding Hygiene', labelKm: 'អនាម័យកូដ' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setCategoryFilter(item.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
              categoryFilter === item.id
                ? 'bg-slate-800 text-white border border-amber-400/60 font-semibold'
                : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
            } ${isKm ? 'font-khmer' : ''}`}
          >
            {isKm ? item.labelKm : item.labelEn}
          </button>
        ))}
      </div>

      {/* Interactive Split: D3 Graph Canvas + Live Tokenizer Behavior Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* D3 Graph Canvas */}
        <div className="xl:col-span-8 rounded-xl border border-slate-800 bg-slate-950/90 p-3 overflow-x-auto">
          <svg
            ref={svgRef}
            className="w-full h-auto min-w-[640px]"
            aria-label={tr(
              'Interactive D3 Khmer linguistics hierarchy knowledge graph',
              'ក្រាហ្វ D3 បង្ហាញឋានានុក្រមភាសាវិទ្យាខ្មែរ'
            )}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-amber-300">{tr('Root', 'ឫស')}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-sky-300">{tr('Scriptio Continua', 'សំណេរជាប់គ្នា')}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-emerald-300">{tr('Coeng Stacks', 'ជើងព្យញ្ជនៈ')}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-violet-300">{tr('Vowels & Diacritics', 'ស្រៈ និងវណ្ណយុត្ត')}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-rose-300">{tr('Encoding Hygiene', 'អនាម័យកូដ')}</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-slate-500">
              <MousePointerClick className="w-3.5 h-3.5" />
              <span>{tr('Hover to inspect · Click to pin', 'ដាក់លើដើម្បីមើល · ចុចដើម្បីខ្ទាស់')}</span>
            </div>
          </div>
        </div>

        {/* Live Node Tokenizer Behavior Inspector */}
        <aside className="xl:col-span-4 rounded-xl border border-slate-800 bg-slate-950 p-5 space-y-4">
          <div className="space-y-1.5 border-b border-slate-800 pb-3">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
              <span className={activePalette.badge}>
                {isKm ? activePalette.labelKm : activePalette.labelEn}
              </span>
              <span className="text-slate-500">
                {hoveredNodeId
                  ? tr('Hover Preview', 'កំពុងពិនិត្យ')
                  : tr('Pinned Node', 'បានខ្ទាស់')}
              </span>
            </div>
            <h4 className={`text-base font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {isKm ? activeNode.nameKm : activeNode.nameEn}
            </h4>
            <div className="text-xs font-mono text-slate-400">
              {activeNode.unicodeRange}
            </div>
          </div>

          {/* Authentic Khmer Sample & Codepoints */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
              <Code2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{tr('Example & Codepoint Structure', 'ឧទាហរណ៍ និងលំដាប់កូដយូនីកូដ')}</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
              <div className="text-lg font-khmer text-amber-200">{activeNode.exampleKhmer}</div>
              <div className="text-[11px] font-mono text-slate-400 break-words">
                {activeNode.codepointBreakdown}
              </div>
            </div>
          </div>

          {/* Quantitative Token Comparison */}
          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-0.5">
              <div className="text-[10px] font-mono text-slate-400">
                {tr('LLaMA-3 / GPT', 'LLaMA-3 / GPT')}
              </div>
              <div className="text-base font-bold font-mono tabular-nums text-rose-400">
                {activeNode.westernTokensPerUnit}
              </div>
              <div className="text-[10px] font-mono text-slate-500">{tr('tokens', 'ថូខិន')}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-0.5">
              <div className="text-[10px] font-mono text-slate-400">
                {tr('Khmer SPM 32k', 'Khmer SPM 32k')}
              </div>
              <div className="text-base font-bold font-mono tabular-nums text-emerald-400">
                {activeNode.khmerSpmTokensPerUnit}
              </div>
              <div className="text-[10px] font-mono text-slate-500">{tr('tokens', 'ថូខិន')}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-0.5">
              <div className="text-[10px] font-mono text-slate-400">
                {tr('Compression', 'ការបង្រួម')}
              </div>
              <div className="text-base font-bold font-mono tabular-nums text-amber-400">
                {activeNode.compressionGain}
              </div>
              <div className="text-[10px] font-mono text-slate-500">{tr('gain', 'ចំណេញ')}</div>
            </div>
          </div>

          {/* Standard Tokenizer Failure Mode */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className={isKm ? 'font-khmer' : ''}>
                {tr('Standard Byte-Fallback Behavior', 'ឥរិយាបថថូខិនណាយស័រស្តង់ដារ (Byte-Fallback)')}
              </span>
            </div>
            <p className={`text-xs text-slate-300 leading-relaxed ${isKm ? 'font-khmer' : ''}`}>
              {isKm ? activeNode.westernBehaviorKm : activeNode.westernBehaviorEn}
            </p>
          </div>

          {/* Khmer-Optimized SentencePiece Strategy */}
          <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300 pt-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className={isKm ? 'font-khmer' : ''}>
                {tr('Khmer SentencePiece Optimization', 'យុទ្ធសាស្ត្រ Khmer SentencePiece BPE')}
              </span>
            </div>
            <p className={`text-xs text-slate-300 leading-relaxed ${isKm ? 'font-khmer' : ''}`}>
              {isKm ? activeNode.khmerSpmBehaviorKm : activeNode.khmerSpmBehaviorEn}
            </p>
          </div>

          {/* Quick Jump List for Keyboard / Touch Discovery */}
          <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500">
              <Layers className="w-3 h-3" />
              <span>{tr('Quick Concept Jump:', 'ជ្រើសរើសថ្នាំងរហ័ស៖')}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allNodes
                .filter((n) => n.id !== 'khmer-unicode-root')
                .map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onMouseEnter={() => setHoveredNodeId(n.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => setPinnedNodeId(n.id)}
                    className={`px-2 py-1 rounded text-[11px] font-mono transition-colors ${
                      activeNode.id === n.id
                        ? 'bg-amber-400 text-slate-950 font-semibold'
                        : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                    }`}
                  >
                    {isKm ? n.shortLabelKm : n.shortLabelEn}
                  </button>
                ))}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
};
