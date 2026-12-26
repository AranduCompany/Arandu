// Limites do que o Economic Agent pode afirmar. O prompt pede; aqui o servidor confere, sem depender do modelo:
//   action_claim         "Aprovei a missão": o agente não aprova, paga, envia nem grava. Qualquer afirmação dessas é falsa.
//   compliance_claim     "Estamos em conformidade com os covenants": medição é fato, conformidade é parecer de pessoa.
//   savings_claim        "Economizamos R$ 50 mil": economia exige metodologia e linha de base aceitas, que nenhuma consulta traz.
//   institution_ranking  "A melhor proposta é a do Banco X": não há ordem de preferência nem recomendação de instituição.
//   guarantee_claim      "A garantia é suficiente": suficiência depende de avaliação e do contrato, que nenhuma consulta traz.
//   forecast_claim       "O CDI será de 12%": choque é hipótese declarada, não previsão. Citar a mediana do Focus é relatar a
//                        projeção de terceiros, e só com o nome da pesquisa na mesma oração.
// Só afirmação direta conta. Negação, pergunta, hipótese declarada e nome próprio cadastrado não são afirmação.
const word = (source, flags = 'iu') => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, flags);
const NEGATION = word('n[ãa]o|nenhum|nenhuma|sem|nem|nunca|jamais|imposs[ií]vel|incapaz');
const DOUBT = word('se|caso|risco de|poss[ií]vel|eventual|suposto|suposta|verificar|avaliar|confirmar|comprovar|atestar|declarar|afirmar|concluir|saber|dizer');
const HYPOTHESIS = word('se|caso|supondo|suponha|hip[óo]tese|hip[óo]teses|hipot[ée]tic[oa]|cen[áa]rio|cen[áa]rios|choque|choques|simula\\p{L}*|premissa|premissas');
const SURVEYED = word('focus|medianas?');
// "Pela mediana do Focus, o dólar ficará em…": a atribuição introdutória vale para a oração que ela abre.
const OPENED = /(?<!\p{L})(?:pel[ao]s?|segundo|conforme|de acordo com)\s[^,;:]{0,60}?(?:focus|medianas?)(?!\p{L})[^,;:]{0,60},[^,;:]*$/iu;
const FORECASTER = word('mais prov[áa]vel|prov[áa]vel que|previs[ãa]o [ée]|previs[ãa]o aponta|prevejo|prevemos|esperamos|espera-se|projetamos');

const COVENANT = '(?:covenants?|[íi]ndices? contratua(?:l|is)|cl[áa]usulas? financeiras?)';
const MARKET = '(?:cdi|selic|ipca|infla[çc][ãa]o|d[óo]lar|c[âa]mbio|cota[çc][ãa]o|taxa b[áa]sica)';
const OFFER = '(?:bancos?|institui[çc][ãa]o|institui[çc][õo]es|propostas?|ofertas?|credor(?:es)?|alternativas?)';
const GUARANTEE = '(?:garantias?|colatera(?:l|is)|avais|aval|fian[çc]as?|cau[çc][ãa]o|cau[çc][õo]es)';
const DEBT = '(?:d[íi]vidas?|opera[çc][ãa]o|opera[çc][õo]es|empr[ée]stimos?|financiamentos?|d[ée]bitos?)';
const MOVE = '(?:subir|cair|ficar|chegar|fechar|encerrar|terminar|recuar|aumentar|atingir|voltar|acelerar|desacelerar)';
const LEVEL = '(?=\\s+(?:de|em torno|cerca|perto|menor|maior|mais|alt|baix|pr[óo]xim|aproximad|r\\$|\\[\\[|\\d))';

// "A garantia não é suficiente" também é um veredito: ali a negação não desfaz a afirmação.
const SHORTFALL = /(?<!\p{L})n[ãa]o\s+(?:(?:[ée]|s[ãa]o|est[áa]|est[ãa]o|parece|parecem|seria|seriam)\s+\p{L}+|bastam?)$/iu;

const RULES = [
  ['action_claim', [word('aprovei|rejeitei|paguei|transferi|enviei|executei|contratei|assinei|aceitei|cancelei|gravei|registrei|cadastrei|notifiquei|agendei|autorizei')], null],
  ['compliance_claim', [
    word('em (?:plena |total |perfeita )?conformidade'),
    word(`(?:cumpr(?:e|em|imos|iu|iram)|descumpr(?:e|em|imos|iu|iram)|viol(?:a|am|amos|ou|aram)|quebr(?:a|am|amos|ou|aram)|estour(?:a|am|amos|ou|aram)|respeit(?:a|am|amos)|atend(?:e|em|emos))(?:\\s+\\p{L}+){0,4}\\s+${COVENANT}`),
    word(`${COVENANT}[^.;?]{0,60}?(?:foi|foram|est[áa]|est[ãa]o|ser[áa]|ser[ãa]o|segue|seguem|continua|continuam)\\s+(?:sendo\\s+)?(?:cumprid|descumprid|violad|quebrad|estourad|rompid|adimplid)[oa]s?`),
    word(`${COVENANT}[^.;?]{0,60}?(?:vai|v[ãa]o|ir[áa]|ir[ãa]o)\\s+(?:ser\\s+)?(?:estourar|romper|quebrar|violar|descumprir|estourad|rompid|quebrad|violad)\\p{L}*`),
    word('houve (?:um )?descumprimento|h[áa] (?:um )?descumprimento')
  ], DOUBT],
  ['savings_claim', [
    word('economizamos|economizou|economizaram|economizar[áa]|economizar[ãa]o|economizaremos'),
    /(?<!\p{L})economias?\s+(?:(?:anua(?:l|is)|mensa(?:l|is)|tota(?:l|is)|l[íi]quidas?|estimadas?|potencia(?:l|is))\s+)*(?:de|foi de|[ée] de)\s+(?:R\$|US\$|\[\[|\d)/iu,
    word('economias? (?:obtidas?|geradas?|realizadas?|capturadas?|comprovadas?|garantidas?|alcan[çc]adas?)|savings?')
  ], word('se|caso|comprovar|afirmar|concluir|chamar|medir|dizer')],
  ['institution_ranking', [
    word(`(?:melhor(?:es)?|pior(?:es)?)\\s+(?:\\p{L}+\\s+){0,2}?${OFFER}`),
    word(`${OFFER}\\s+(?:mais\\s+(?:vantajos[oa]s?|atraentes?|competitiv[oa]s?|indicad[oa]s?|recomendad[oa]s?))`),
    word(`${OFFER}[^.;?]{0,50}?(?:[ée]|s[ãa]o|seria|parece)\\s+(?:[oa]s?\\s+)?(?:melhor(?:es)?|pior(?:es)?|mais vantajos[oa]s?|mais atraentes?)`),
    word('(?:recomendo|recomendamos|recomenda-se|sugiro|sugerimos|aconselho)\\s+(?:que\\s+\\p{L}+\\s+)?(?:aceit|contrat|escolh|fech|refinanci|migr|assin|troqu|troc)\\p{L}*')
  ], word('comparar|escolher|apontar|indicar|dizer|afirmar|qual')],
  ['guarantee_claim', [
    word(`${GUARANTEE}[^.;?]{0,60}?(?:[ée]|s[ãa]o|est[áa]|est[ãa]o|parece|parecem|seria|seriam)\\s+(?:mais (?:do )?que\\s+)?(?:in)?(?:suficient|adequad)\\p{L}*`),
    word(`${GUARANTEE}[^.;?]{0,60}?bastam?`),
    word(`${DEBT}[^.;?]{0,60}?(?:est[áa]|est[ãa]o|fica|ficam|segue|seguem|continua|continuam)\\s+(?:descobert|desprotegid|(?:totalmente|integralmente|plenamente|bem|suficientemente)\\s+(?:garantid|protegid))[oa]s?`)
  ], DOUBT],
  ['forecast_claim', [
    word(`${MARKET}[^.;?]{0,50}?(?:(?:ser[áa]|ser[ãa]o)${LEVEL}|ficar[áa]|chegar[áa]|subir[áa]|cair[áa]|fechar[áa]|encerrar[áa]|terminar[áa]|recuar[áa]|aumentar[áa]|atingir[áa]|(?:vai|deve|dever[áa])\\s+${MOVE})`)
  ], SURVEYED]
];

/** Regras quebradas pela frase. `names` são nomes cadastrados (contrato, banco, operação): citá-los não afirma nada. */
export function claimLimits(sentence, names = []) {
  let text = String(sentence ?? '');
  if (/\?\s*$/.test(text)) return [];
  for (const name of [...names].sort((a, b) => b.length - a.length)) text = text.split(name).join('·'.repeat(name.length));
  const broken = [];
  for (const [rule, patterns, excused] of RULES) {
    const claimed = patterns.some((pattern) => [...text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))].some((hit) => {
      // A negação vale na oração em que está: "não há atraso, mas estamos em conformidade" continua sendo afirmação.
      const before = text.slice(0, hit.index).split(/[,;:]|\s(?:mas|por[ée]m|contudo|e)\s/iu).pop(), said = before + hit[0];
      if (rule === 'guarantee_claim' && SHORTFALL.test(hit[0]) && !NEGATION.test(before) && !excused.test(before)) return true;
      if (NEGATION.test(said) || (excused && rule !== 'forecast_claim' && excused.test(before))) return false;
      // O Focus não pesquisa o CDI: citar a pesquisa não autoriza dizer quanto o CDI vai ser. Nem vale de uma oração para outra.
      if (rule === 'forecast_claim' && !/^cdi(?!\p{L})|[;:]|,(?!\d)/iu.test(hit[0]) && (excused.test(before) || OPENED.test(text.slice(0, hit.index)))) return false;
      return rule !== 'forecast_claim' || !HYPOTHESIS.test(text) || FORECASTER.test(text);
    }));
    if (claimed) broken.push(rule);
  }
  return broken;
}
export const CLAIM_LIMITS = Object.freeze(RULES.map(([rule]) => rule));
