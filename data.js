// Dati dell'app: giorni, temi, luoghi, avvisi. Orari indicativi: v:1 = da verificare sul sito ufficiale.
// Giorni: 0 = gio 31 dic 2026, 1 = ven 1 gen 2027, 2 = sab 2 gen, 3 = dom 3 gen.

const DAYS = [
  { iso: '2026-12-31', short: 'Gio 31', long: 'giovedì 31 dicembre' },
  { iso: '2027-01-01', short: 'Ven 1', long: 'venerdì 1 gennaio' },
  { iso: '2027-01-02', short: 'Sab 2', long: 'sabato 2 gennaio' },
  { iso: '2027-01-03', short: 'Dom 3', long: 'domenica 3 gennaio' },
];

const TOPICS = [
  { id: 'arte', label: 'Arte e musei' },
  { id: 'antica', label: 'Roma antica' },
  { id: 'chiese', label: 'Chiese' },
  { id: 'piazze', label: 'Piazze e fontane' },
  { id: 'viste', label: 'Panorami' },
  { id: 'cibo', label: 'Mangiare' },
  { id: 'caffe', label: 'Caffè e gelato' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'passeggiate', label: 'Passeggiate' },
  { id: 'sera', label: 'Sera' },
  { id: 'feste', label: 'Feste' },
  { id: 'coperto', label: 'Al coperto' },
];

// Avvisi per giorno, dalle notizie del 24-30 dicembre 2026.
const ADVISORIES = [
  [
    'We Run Rome: percorso chiuso dalle 13, Caracalla riapre alle 18.',
    'Concerto gratuito al Circo Massimo dalle 21. Anello intorno chiuso al traffico dalle 18 (alcune fonti dicono 19).',
    'Bus e tram fino alle 21, poi 12 linee notturne. Metro fino alle 2:30.',
    'Vietato il vetro in zona Circo Massimo dalle 18 alle 7.',
  ],
  [
    'Musei Vaticani e Galleria Borghese chiusi.',
    'Musei civici (Capitolini, Mercati di Traiano, Ara Pacis) aperti 11-20 e gratuiti per Roma Capodarte.',
    'Colosseo: il calendario ufficiale indica 8:30-16:30, ma due guide lo danno chiuso. Verifica prima di andare.',
    'Pantheon 12-17, Castel Sant\u2019Angelo 14:30-19. A San Pietro Messa del Papa al mattino e Angelus alle 12.',
  ],
  [
    'Sabato di festa: centro pieno dal tardo mattino, traffico alto nel pomeriggio.',
    'Al Ghetto molti ristoranti kosher chiusi fino a sera per lo Shabbat.',
  ],
  [
    'Prima domenica del mese: musei statali gratuiti (Colosseo, Castel Sant\u2019Angelo, Barberini, Altemps, Caracalla). Code lunghe.',
    'Musei Vaticani chiusi. Galleria Borghese: prenotazione comunque necessaria, da verificare.',
    'Rientri dalle feste: traffico in aumento dalle 17.',
  ],
];

// kind decide la curva oraria della folla: sight, piazza, serata, cibo, shopping, vista, caffe.
// pop = affollamento di punta (0-1). out = quanto si sta all'aperto (0-1). z = quanto pesa il traffico per arrivarci (0-1).
// h = orari [apre, chiude] o lista di fasce; assente = sempre accessibile. x = eccezioni per giorno (0 = chiuso).
const PLACES = [
  { id: 'colosseo', n: 'Colosseo', t: ['antica'], kind: 'sight', lat: 41.8902, lon: 12.4922, pop: .95, out: .8, z: .6, h: [8.5, 16.5], x: { 1: [8.5, 16.5] }, v: 1, free: [3], near: 'circo', dur: 90, kw: 'anfiteatro flavio gladiatori', note: 'Ultimo ingresso un\u2019ora prima. Il 1° gennaio le fonti sono discordi sull\u2019apertura.' },
  { id: 'fori', n: 'Foro Romano e Palatino', t: ['antica', 'passeggiate'], kind: 'sight', lat: 41.8925, lon: 12.4853, pop: .7, out: 1, z: .5, h: [8.5, 16.5], v: 1, free: [3], near: 'circo', dur: 120, kw: 'rovine via sacra', note: 'Tutto all\u2019aperto e senza riparo: con la pioggia rende poco.' },
  { id: 'foriimp', n: 'Via dei Fori Imperiali', t: ['antica', 'passeggiate'], kind: 'piazza', lat: 41.8933, lon: 12.4862, pop: .6, out: 1, z: .3, near: 'circo', dur: 30, kw: 'passeggiata pedonale', note: 'Si cammina tra i Fori senza biglietto. Bella all\u2019imbrunire, verso le 16:45.' },
  { id: 'traiano', n: 'Mercati di Traiano', t: ['antica', 'arte', 'coperto'], kind: 'sight', lat: 41.8956, lon: 12.4862, pop: .3, out: .4, z: .5, h: [9.5, 19.5], x: { 1: [11, 20] }, free: [1], dur: 75, kw: 'museo fori imperiali', note: 'Poco affollati anche nei giorni pieni. Gratis il 1° gennaio.' },
  { id: 'capitolini', n: 'Musei Capitolini', t: ['arte', 'antica', 'coperto'], kind: 'sight', lat: 41.8931, lon: 12.4828, pop: .5, out: .1, z: .5, h: [9.5, 19.5], x: { 1: [11, 20] }, free: [1], v: 1, dur: 120, kw: 'lupa marco aurelio caravaggio campidoglio', note: 'Dal Tabularium la vista migliore sul Foro. Gratis il 1° gennaio.' },
  { id: 'campidoglio', n: 'Piazza del Campidoglio', t: ['piazze', 'viste'], kind: 'vista', lat: 41.8934, lon: 12.4829, pop: .5, out: 1, z: .4, near: 'circo', dur: 25, kw: 'michelangelo terrazza foro', note: 'Dietro il palazzo c\u2019è l\u2019affaccio gratuito sul Foro.' },
  { id: 'vittoriano', n: 'Vittoriano e terrazze', t: ['viste', 'arte'], kind: 'vista', lat: 41.8946, lon: 12.4831, pop: .6, out: .7, z: .7, h: [9.5, 19.5], v: 1, dur: 45, kw: 'altare della patria ascensore panoramico piazza venezia', note: 'Ascensore panoramico a pagamento, terrazze intermedie gratuite.' },
  { id: 'circo', n: 'Circo Massimo', t: ['antica', 'feste', 'passeggiate'], kind: 'vista', lat: 41.8861, lon: 12.4853, pop: .35, out: 1, z: .8, dur: 30, kw: 'concerto capodanno mannoia noemi mannarino', note: 'Il 31 sera concerto gratuito dalle 21: folla enorme e strade chiuse dalle 18.' },
  { id: 'bocca', n: 'Bocca della Verità', t: ['chiese', 'antica'], kind: 'sight', lat: 41.8881, lon: 12.4814, pop: .45, out: .5, z: .8, h: [9.5, 17.5], near: 'circo', dur: 20, kw: 'santa maria in cosmedin', note: 'Coda per la foto di solito 15-30 minuti.' },
  { id: 'aranci', n: 'Giardino degli Aranci', t: ['viste', 'passeggiate'], kind: 'vista', lat: 41.8847, lon: 12.4803, pop: .5, out: 1, z: .5, h: [7, 18], near: 'circo', dur: 40, kw: 'aventino buco della serratura tramonto savello', note: 'Tramonto verso le 16:50. A due passi il buco della serratura dei Cavalieri di Malta.' },
  { id: 'caracalla', n: 'Terme di Caracalla', t: ['antica'], kind: 'sight', lat: 41.8790, lon: 12.4924, pop: .3, out: 1, z: .8, h: [9, 16.5], v: 1, free: [3], dur: 75, kw: 'terme rovine', note: 'Il 31 la zona è bloccata dalla We Run Rome dalle 13 alle 18.' },
  { id: 'sanclemente', n: 'Basilica di San Clemente', t: ['chiese', 'antica', 'coperto'], kind: 'sight', lat: 41.8893, lon: 12.4976, pop: .3, out: .1, z: .5, h: [[10, 12.5], [15, 17.5]], x: { 3: [12, 17.5] }, v: 1, dur: 50, kw: 'sotterranei mitreo mosaico', note: 'Tre livelli, dal medioevo al mitreo romano. Sotterranei a pagamento.' },
  { id: 'laterano', n: 'San Giovanni in Laterano', t: ['chiese', 'coperto'], kind: 'sight', lat: 41.8859, lon: 12.5057, pop: .35, out: .1, z: .7, h: [7, 18.5], dur: 45, kw: 'basilica scala santa', note: 'La cattedrale di Roma. Scala Santa di fronte.' },
  { id: 'maggiore', n: 'Santa Maria Maggiore', t: ['chiese', 'coperto'], kind: 'sight', lat: 41.8976, lon: 12.4984, pop: .5, out: .1, z: .7, h: [7, 18.75], dur: 40, kw: 'basilica mosaici tomba papa francesco', note: 'Controlli all\u2019ingresso; più visitatori del solito per la tomba di papa Francesco.' },
  { id: 'monti', n: 'Rione Monti', t: ['cibo', 'sera', 'shopping', 'passeggiate'], kind: 'serata', lat: 41.8950, lon: 12.4905, pop: .55, out: .7, z: .4, dur: 90, kw: 'aperitivo vintage piazza madonna dei monti botteghe', note: 'Botteghe e vintage di giorno, aperitivo in piazzetta la sera.' },
  { id: 'mercatocentrale', n: 'Mercato Centrale Termini', t: ['cibo', 'coperto'], kind: 'cibo', lat: 41.8996, lon: 12.5029, pop: .5, out: 0, z: .8, h: [8, 24], v: 1, dur: 60, kw: 'street food pizza trapizzino stazione', note: 'Al coperto, tanti banchi diversi: comodo se piove o se non avete prenotato.' },
  { id: 'trevi', n: 'Fontana di Trevi', t: ['piazze'], kind: 'piazza', lat: 41.9009, lon: 12.4833, pop: 1, out: 1, z: .3, dur: 20, kw: 'fontana monetina', note: 'Accesso al bordo vasca contingentato di giorno. Prima delle 9 o dopo le 23 è un altro posto.' },
  { id: 'quirinale', n: 'Piazza del Quirinale', t: ['piazze', 'viste'], kind: 'vista', lat: 41.8996, lon: 12.4870, pop: .25, out: 1, z: .4, dur: 15, kw: 'dioscuri tramonto', note: 'Affaccio tranquillo sui tetti verso San Pietro.' },
  { id: 'barberini', n: 'Palazzo Barberini', t: ['arte', 'coperto'], kind: 'sight', lat: 41.9034, lon: 12.4902, pop: .3, out: .1, z: .7, h: [10, 19], x: { 1: [10, 19] }, v: 1, free: [3], dur: 90, kw: 'caravaggio raffaello fornarina giuditta', note: 'Caravaggio, Raffaello, Bernini e Borromini quasi senza coda.' },
  { id: 'spagna', n: 'Piazza di Spagna', t: ['piazze', 'feste'], kind: 'piazza', lat: 41.9057, lon: 12.4823, pop: .85, out: 1, z: .3, dur: 25, kw: 'trinita dei monti scalinata barcaccia', note: 'Sulla scalinata non ci si può sedere. Luminarie e albero nel periodo delle feste.' },
  { id: 'condotti', n: 'Via dei Condotti', t: ['shopping'], kind: 'shopping', lat: 41.9053, lon: 12.4805, pop: .65, out: .8, z: .3, h: [10, 19.5], x: { 1: 0 }, v: 1, dur: 45, kw: 'lusso moda boutique', note: 'Le grandi firme. Il 1° gennaio quasi tutto chiuso.' },
  { id: 'corso', n: 'Via del Corso', t: ['shopping', 'feste', 'passeggiate'], kind: 'shopping', lat: 41.9030, lon: 12.4800, pop: .85, out: .9, z: .3, h: [10, 20], x: { 1: [12, 20] }, v: 1, dur: 60, kw: 'negozi luminarie', note: 'Luminarie accese dal tramonto. Il 1° molti negozi chiusi, ma si passeggia.' },
  { id: 'margutta', n: 'Via Margutta', t: ['passeggiate', 'arte'], kind: 'vista', lat: 41.9082, lon: 12.4800, pop: .2, out: 1, z: .2, dur: 20, kw: 'artisti gallerie vacanze romane', note: 'Cento metri più in là di via del Babuino e non c\u2019è nessuno.' },
  { id: 'popolo', n: 'Piazza del Popolo', t: ['piazze'], kind: 'piazza', lat: 41.9107, lon: 12.4764, pop: .55, out: 1, z: .5, dur: 20, kw: 'obelisco chiese gemelle', note: 'Spaziosa: anche quando è piena non ci si sente stretti.' },
  { id: 'smpopolo', n: 'Santa Maria del Popolo', t: ['chiese', 'arte', 'coperto'], kind: 'sight', lat: 41.9114, lon: 12.4764, pop: .3, out: .1, z: .5, h: [[8.5, 12.5], [16, 18]], v: 1, dur: 25, kw: 'caravaggio cappella cerasi chigi raffaello bernini', note: 'Due Caravaggio nella cappella Cerasi. Niente visite durante le messe.' },
  { id: 'pincio', n: 'Terrazza del Pincio', t: ['viste', 'passeggiate'], kind: 'vista', lat: 41.9112, lon: 12.4795, pop: .5, out: 1, z: .4, dur: 30, kw: 'tramonto belvedere', note: 'Il tramonto classico su piazza del Popolo e San Pietro, verso le 16:50.' },
  { id: 'villaborghese', n: 'Villa Borghese', t: ['passeggiate'], kind: 'vista', lat: 41.9137, lon: 12.4853, pop: .3, out: 1, z: .4, h: [7, 18], dur: 60, kw: 'parco laghetto verde', note: 'Per staccare dalla folla. Buia presto: meglio prima delle 16:30.' },
  { id: 'borghese', n: 'Galleria Borghese', t: ['arte', 'coperto'], kind: 'sight', lat: 41.9142, lon: 12.4921, pop: .55, out: .1, z: .6, h: [9, 19], x: { 1: 0 }, v: 1, free: [3], dur: 120, kw: 'bernini caravaggio canova apollo dafne', note: 'Solo su prenotazione, turni di due ore. Chiusa il 1° gennaio.' },
  { id: 'arapacis', n: 'Ara Pacis', t: ['antica', 'arte', 'coperto'], kind: 'sight', lat: 41.9061, lon: 12.4754, pop: .25, out: .1, z: .6, h: [9.5, 19.5], x: { 1: [11, 20] }, free: [1], dur: 45, kw: 'augusto museo meier', note: 'Visita breve e luminosa. Gratis il 1° gennaio.' },
  { id: 'pantheon', n: 'Pantheon', t: ['antica', 'chiese', 'coperto'], kind: 'sight', lat: 41.8986, lon: 12.4769, pop: .9, out: .2, z: .2, h: [9, 19], x: { 1: [12, 17] }, v: 1, free: [3], dur: 30, kw: 'rotonda cupola oculo', note: 'Biglietto 5 €, coda in piazza. Se piove, l\u2019acqua entra dall\u2019oculo: da vedere.' },
  { id: 'eustachio', n: 'Sant\u2019Eustachio Il Caffè', t: ['caffe'], kind: 'caffe', lat: 41.8983, lon: 12.4756, pop: .6, out: .2, z: .2, h: [7.5, 24], v: 1, dur: 15, kw: 'espresso gran caffe bar', note: 'Al banco si fa in cinque minuti anche con la fila.' },
  { id: 'giolitti', n: 'Giolitti', t: ['caffe'], kind: 'caffe', lat: 41.9010, lon: 12.4772, pop: .6, out: .2, z: .2, h: [7, 24], v: 1, dur: 15, kw: 'gelato gelateria panna', note: 'Prima la cassa, poi il banco.' },
  { id: 'ignazio', n: 'Sant\u2019Ignazio di Loyola', t: ['chiese', 'arte', 'coperto'], kind: 'sight', lat: 41.8990, lon: 12.4797, pop: .5, out: .1, z: .2, h: [9, 23.5], v: 1, dur: 25, kw: 'pozzo finta cupola specchio barocco', note: 'La fila è per lo specchio, non per la chiesa: il soffitto si guarda anche senza.' },
  { id: 'doria', n: 'Galleria Doria Pamphilj', t: ['arte', 'coperto'], kind: 'sight', lat: 41.8978, lon: 12.4812, pop: .3, out: 0, z: .3, h: [9, 19], x: { 1: 0 }, v: 1, dur: 90, kw: 'velazquez caravaggio palazzo', note: 'Palazzo privato, raramente pieno. Chiusa il 1° gennaio.' },
  { id: 'sanluigi', n: 'San Luigi dei Francesi', t: ['chiese', 'arte', 'coperto'], kind: 'sight', lat: 41.8996, lon: 12.4747, pop: .5, out: .1, z: .2, h: [[9.5, 12.75], [14.5, 18.5]], v: 1, dur: 20, kw: 'caravaggio san matteo cappella contarelli', note: 'I tre San Matteo di Caravaggio. Serve una moneta per la luce.' },
  { id: 'agostino', n: 'Sant\u2019Agostino', t: ['chiese', 'arte', 'coperto'], kind: 'sight', lat: 41.9009, lon: 12.4742, pop: .2, out: .1, z: .2, h: [[7.5, 12], [16, 19.5]], v: 1, dur: 15, kw: 'caravaggio madonna dei pellegrini raffaello', note: 'Un Caravaggio e un Raffaello quasi in solitudine.' },
  { id: 'altemps', n: 'Palazzo Altemps', t: ['arte', 'antica', 'coperto'], kind: 'sight', lat: 41.9012, lon: 12.4729, pop: .2, out: .1, z: .3, h: [9.5, 19], x: { 1: [10.25, 17.75] }, v: 1, free: [3], dur: 60, kw: 'museo nazionale romano sculture ludovisi', note: 'Scultura antica in un palazzo rinascimentale, quasi sempre vuoto.' },
  { id: 'navona', n: 'Piazza Navona', t: ['piazze', 'feste'], kind: 'piazza', lat: 41.8992, lon: 12.4731, pop: .85, out: 1, z: .2, dur: 30, kw: 'bernini fontana dei fiumi befana mercatino giostra', note: 'Mercatino della Befana, di solito fino al 6 gennaio.' },
  { id: 'bramante', n: 'Chiostro del Bramante', t: ['arte', 'caffe', 'coperto'], kind: 'sight', lat: 41.9000, lon: 12.4713, pop: .3, out: .1, z: .2, h: [10, 20], v: 1, dur: 60, kw: 'mostra caffetteria', note: 'Mostra temporanea e una caffetteria tranquilla al primo piano.' },
  { id: 'campo', n: 'Campo de\u2019 Fiori', t: ['piazze', 'cibo', 'sera'], kind: 'serata', lat: 41.8956, lon: 12.4722, pop: .65, out: 1, z: .3, dur: 30, kw: 'mercato giordano bruno aperitivo', note: 'Mercato al mattino (non la domenica), locali la sera.' },
  { id: 'giubbonari', n: 'Via dei Giubbonari e dintorni', t: ['cibo'], kind: 'cibo', lat: 41.8941, lon: 12.4741, pop: .6, out: .3, z: .3, h: [[12, 15.5], [19, 23.5]], v: 1, dur: 90, kw: 'roscioli forno carbonara filetti di baccala trattoria', note: 'Zona di forni e trattorie storiche. A cena si entra solo con prenotazione.' },
  { id: 'argentina', n: 'Largo di Torre Argentina', t: ['antica'], kind: 'sight', lat: 41.8955, lon: 12.4769, pop: .4, out: 1, z: .8, h: [9.5, 16], v: 1, dur: 25, kw: 'area sacra gatti cesare', note: 'Dall\u2019alto si vede gratis a ogni ora; la passerella in basso è a pagamento.' },
  { id: 'ghetto', n: 'Ghetto e Portico d\u2019Ottavia', t: ['cibo', 'passeggiate', 'antica'], kind: 'cibo', lat: 41.8925, lon: 12.4785, pop: .5, out: .7, z: .4, dur: 75, kw: 'carciofi alla giudia ebraico kosher', note: 'Carciofi alla giudia. Di sabato molti ristoranti kosher aprono solo la sera.' },
  { id: 'tiberina', n: 'Isola Tiberina', t: ['passeggiate'], kind: 'vista', lat: 41.8905, lon: 12.4777, pop: .25, out: 1, z: .4, dur: 20, kw: 'tevere ponte fabricio', note: 'Dieci minuti di quiete tra Ghetto e Trastevere.' },
  { id: 'trastevere', n: 'Trastevere', t: ['cibo', 'sera', 'passeggiate', 'chiese'], kind: 'serata', lat: 41.8895, lon: 12.4697, pop: .75, out: .8, z: .5, dur: 120, kw: 'santa maria in trastevere vicoli trattorie aperitivo', note: 'Di giorno vicoli e Santa Maria in Trastevere, la sera è il quartiere più pieno.' },
  { id: 'sisto', n: 'Ponte Sisto e lungotevere', t: ['passeggiate', 'viste'], kind: 'vista', lat: 41.8924, lon: 12.4708, pop: .35, out: 1, z: .4, dur: 20, kw: 'tevere tramonto cupola', note: 'Il cupolone in fondo al fiume, al tramonto.' },
  { id: 'gianicolo', n: 'Terrazza del Gianicolo', t: ['viste', 'passeggiate'], kind: 'vista', lat: 41.8915, lon: 12.4613, pop: .35, out: 1, z: .6, dur: 40, kw: 'belvedere garibaldi cannone', note: 'Il cannone spara a mezzogiorno. Vista su tutta la città.' },
  { id: 'testaccio', n: 'Mercato di Testaccio', t: ['cibo', 'coperto'], kind: 'cibo', lat: 41.8765, lon: 12.4749, pop: .4, out: .2, z: .7, h: [7, 15.5], x: { 1: 0, 3: 0 }, v: 1, dur: 60, kw: 'street food panino allesso romano', note: 'Pranzo ai banchi, cucina romana vera. Chiuso domenica e festivi.' },
  { id: 'santangelo', n: 'Castel Sant\u2019Angelo', t: ['arte', 'viste', 'antica'], kind: 'sight', lat: 41.9031, lon: 12.4663, pop: .6, out: .4, z: .6, h: [9, 19.5], x: { 1: [14.5, 19] }, v: 1, free: [3], dur: 90, kw: 'mausoleo adriano terrazza ponte', note: 'Dalla terrazza in cima si vede tutta Roma.' },
  { id: 'sanpietro', n: 'Basilica di San Pietro', t: ['chiese', 'arte', 'feste'], kind: 'sight', lat: 41.9022, lon: 12.4539, pop: .95, out: .5, z: .7, h: [7, 18.5], x: { 0: [7, 15], 1: [13, 18.5] }, v: 1, dur: 90, kw: 'vaticano cupola pieta michelangelo presepe albero papa', note: 'Coda ai controlli in piazza. Presepe e albero fino a gennaio. Il 31 pomeriggio Te Deum, il 1° mattina Messa del Papa.' },
  { id: 'vaticani', n: 'Musei Vaticani', t: ['arte', 'coperto'], kind: 'sight', lat: 41.9065, lon: 12.4536, pop: .95, out: .1, z: .7, h: [8, 20], x: { 0: [8, 15], 1: 0, 3: 0 }, v: 1, dur: 180, kw: 'cappella sistina raffaello stanze', note: 'Senza prenotazione la coda supera l\u2019ora. Chiusi il 1° e la domenica 3. Orario del 31 da verificare.' },
  { id: 'colarienzo', n: 'Via Cola di Rienzo', t: ['shopping', 'cibo'], kind: 'shopping', lat: 41.9075, lon: 12.4625, pop: .5, out: .8, z: .7, h: [10, 20], x: { 1: 0 }, v: 1, dur: 60, kw: 'prati negozi castroni', note: 'Lo shopping dei romani, più largo e meno turistico del Corso.' },
];

// Numeri e informazioni pratiche, raccolti il 31 dicembre 2026. I prezzi possono cambiare.
const INFO = {
  taxi: [
    ['ChiamaTaxi del Comune', '060609'], ['Radiotaxi 3570', '063570'], ['Pronto Taxi 6645', '066645'],
    ['Samarcanda', '065551'], ['La Capitale', '064994'], ['Taxi Tevere', '064157'],
  ],
  taxiNotes: [
    'I taxi ufficiali sono bianchi, con tassametro e licenza sulla portiera.',
    'Chiamata da radiotaxi: supplemento di circa 3,50 €.',
    'Tariffa fissa centro (entro le Mura Aureliane) e Fiumicino: 55 €. Ciampino: 40 € secondo la fonte più recente, da confermare con il tassista.',
    'App: FreeNow, itTaxi, Uber.',
    'La notte del 31 trovare un taxi è difficile: conviene la metro, aperta fino alle 2:30.',
  ],
  sos: [
    ['Emergenze, numero unico', '112'], ['Polizia Locale di Roma', '0667691'], ['Comune di Roma', '060606'],
    ['Turismo e cultura', '060608'], ['ATAC e Roma Mobilità', '0657003'],
  ],
  hospitals: 'Pronto soccorso vicini al centro: Santo Spirito (lungotevere in Sassia), Fatebenefratelli (Isola Tiberina), Policlinico Umberto I, San Giovanni Addolorata.',
  transit: [
    'Metro: di norma 5:30-23:30, venerdì e sabato fino all\u20191:30. Giovedì 31 fino alle 2:30. Orari del 1° gennaio da verificare su ATAC.',
    'Giovedì 31: bus e tram fino alle 21, poi 12 linee notturne fino alle 2:30. Linea 100 sospesa, 40 linee deviate.',
    'Biglietto BIT 1,50 €, vale 100 minuti e una corsa in metro. 24 ore 8,50 €, 48 ore 15 €, 72 ore 22 €.',
    'Tap&Go: si paga anche avvicinando carta o telefono al tornello o alla validatrice.',
  ],
  links: [['ATAC, orari e avvisi', 'https://www.atac.roma.it'], ['Roma Mobilità, mappe e deviazioni', 'https://romamobilita.it']],
};
