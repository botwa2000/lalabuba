"use strict";
// Winter, Ramadan and 23 April Children's Day (growth plan G1, 2026-12-24).
// Pure data in the shape of lib/seasonal-topics.js, which merges it in. Column order:
// en, de, fr, es, pt, ru, it, nl, pl, tr, zh, hi.
//
// Pictures: no text, digits, flags with writing or real people in a subject (AI
// lettering is mangled; 23 April pictures never show Atatürk). Ramadan pictures show
// lanterns, the moon, the table and sweets — never a person praying or a prophet.
// No dates in the texts: Ramadan moves ~11 days earlier every year.

const TOPICS = {
  winter: {
    slug: ["winter", "winter", "hiver", "invierno", "inverno", "zima", "inverno", "winter", "zima", "kis", "dongtian", "sardi"],
    name: ["Winter", "Winter", "Hiver", "Invierno", "Inverno", "Зима", "Inverno", "Winter", "Zima", "Kış", "冬天", "सर्दी"],
    h1: ["Winter Coloring Pages", "Winter Ausmalbilder", "Coloriages hiver", "Dibujos de invierno para colorear", "Desenhos de inverno para colorir", "Раскраски «Зима»", "Disegni invernali da colorare", "Winter kleurplaten", "Kolorowanki zima", "Kış Boyama Sayfaları", "冬天涂色页", "सर्दी के रंग भरने के चित्र"],
    intro: [
      "Sledding down a snowy hill, a snowball fight, ice skating, a big snowflake and a cozy cottage under the snow: winter pictures to color online, or to print for a cold afternoon at home or in class.",
      "Schlittenfahren, Schneeballschlacht, Eislaufen, eine große Schneeflocke und ein gemütliches Häuschen im Schnee: Winterbilder zum Ausmalen – online oder ausgedruckt für einen kalten Nachmittag zu Hause oder in der Kita.",
      "Descente en luge, bataille de boules de neige, patin à glace, grand flocon et petite maison sous la neige : des dessins d'hiver à colorier en ligne, ou à imprimer pour un après-midi froid à la maison ou en classe.",
      "Trineos cuesta abajo, guerra de bolas de nieve, patinaje sobre hielo, un gran copo y una casita bajo la nieve: dibujos de invierno para colorear en línea o imprimir para una tarde fría en casa o en clase.",
      "Trenó na ladeira, guerra de bolas de neve, patinação no gelo, um grande floco e uma casinha coberta de neve: desenhos de inverno para colorir online ou imprimir para uma tarde fria em casa ou na escola.",
      "Катание на санках, игра в снежки, коньки, большая снежинка и уютный домик под снегом: зимние картинки, которые можно раскрасить онлайн или распечатать для холодного вечера дома или в детском саду.",
      "Slittino sulla collina, battaglia a palle di neve, pattinaggio, un grande fiocco di neve e una casetta sotto la neve: disegni invernali da colorare online o da stampare per un pomeriggio freddo a casa o a scuola.",
      "Sleeën van de heuvel, een sneeuwballengevecht, schaatsen, een grote sneeuwvlok en een knus huisje in de sneeuw: winterplaten om online te kleuren of te printen voor een koude middag thuis of in de klas.",
      "Zjazd na sankach, bitwa na śnieżki, łyżwy, duży płatek śniegu i przytulny domek pod śniegiem: zimowe obrazki do kolorowania online albo do druku na zimne popołudnie w domu lub w przedszkolu.",
      "Kızakla kayan çocuklar, kartopu savaşı, buz pateni, kocaman bir kar tanesi ve karlar altında sıcacık bir ev: kış mevsimi boyama sayfaları. Çevrimiçi boya ya da evde, anaokulunda ve sınıfta kullanmak için yazdır.",
      "滑雪橇、打雪仗、溜冰、大雪花，还有雪中温暖的小屋：冬天主题的涂色图，可以在线涂色，也可以打印出来，在家里或课堂上度过寒冷的下午。",
      "बर्फ़ीली ढलान पर स्लेज, बर्फ़ के गोलों का खेल, आइस स्केटिंग, बड़ा हिमकण और बर्फ़ से ढका प्यारा घर: सर्दियों के चित्र ऑनलाइन रंगें, या घर और कक्षा के लिए प्रिंट करें।",
    ],
  },
  ramadan: {
    slug: ["ramadan", "ramadan", "ramadan", "ramadan", "ramada", "ramadan", "ramadan", "ramadan", "ramadan", "ramazan", "zhaiyue", "ramzan"],
    name: ["Ramadan", "Ramadan", "Ramadan", "Ramadán", "Ramadã", "Рамадан", "Ramadan", "Ramadan", "Ramadan", "Ramazan", "斋月", "रमज़ान"],
    h1: ["Ramadan Coloring Pages", "Ramadan Ausmalbilder", "Coloriages Ramadan", "Dibujos de Ramadán para colorear", "Desenhos de Ramadã para colorir", "Раскраски на Рамадан", "Disegni di Ramadan da colorare", "Ramadan kleurplaten", "Kolorowanki Ramadan", "Ramazan Boyama Sayfaları", "斋月涂色页", "रमज़ान के रंग भरने के चित्र"],
    intro: [
      "A crescent moon with lanterns, a mosque at night, the iftar table, the Ramadan drummer and sweets for Eid: pictures to color during Ramadan and for the Eid holiday. Color them online, or print one for each evening.",
      "Mondsichel mit Laternen, eine Moschee bei Nacht, der Iftar-Tisch, der Ramadan-Trommler und Süßigkeiten zum Zuckerfest: Ausmalbilder für den Ramadan und das Fest danach. Online ausmalen oder für jeden Abend eins ausdrucken.",
      "Un croissant de lune et des lanternes, une mosquée la nuit, la table de l'iftar, le tambour du Ramadan et les friandises de l'Aïd : des dessins à colorier pendant le Ramadan et pour la fête de l'Aïd, en ligne ou à imprimer.",
      "Una luna creciente con farolillos, una mezquita de noche, la mesa del iftar, el tamborilero de Ramadán y dulces para el Eid: dibujos para colorear durante el Ramadán y la fiesta del Eid, en línea o impresos.",
      "Lua crescente com lanternas, uma mesquita à noite, a mesa do iftar, o tocador de tambor do Ramadã e doces para o Eid: desenhos para colorir durante o Ramadã e na festa do Eid, online ou impressos.",
      "Полумесяц с фонариками, мечеть ночью, стол для ифтара, барабанщик Рамадана и сладости на Ураза-байрам: раскраски на месяц Рамадан и праздник после него. Раскрашивай онлайн или распечатай по одной на каждый вечер.",
      "Una falce di luna con le lanterne, una moschea di notte, la tavola dell'iftar, il tamburino del Ramadan e i dolci per l'Eid: disegni da colorare durante il Ramadan e per la festa, online o da stampare.",
      "Een maansikkel met lantaarns, een moskee in de nacht, de iftartafel, de ramadantrommelaar en snoep voor het Suikerfeest: kleurplaten voor de ramadan en het Suikerfeest, online of om te printen.",
      "Półksiężyc z lampionami, meczet nocą, stół na iftar, ramadanowy dobosz i słodycze na Id al-Fitr: obrazki do kolorowania w czasie ramadanu i na święto po nim, online albo do druku.",
      "Hilal ve fenerler, geceleyin cami, iftar sofrası, Ramazan davulcusu ve bayram şekerleri: Ramazan ayı ve Ramazan Bayramı için boyama sayfaları. Çevrimiçi boya ya da evde ve okul öncesi etkinliklerde kullanmak için yazdır.",
      "新月与灯笼、夜晚的清真寺、开斋饭餐桌、斋月鼓手和开斋节的糖果：适合斋月和开斋节的涂色图，可以在线涂色，也可以打印。",
      "चाँद और लालटेन, रात में मस्जिद, इफ़्तार का दस्तरख़ान, रमज़ान का ढोलकिया और ईद की मिठाइयाँ: रमज़ान और ईद के लिए रंग भरने के चित्र। ऑनलाइन रंगें या प्रिंट करें।",
    ],
  },
  childrensday: {
    slug: ["childrens-day-april-23", "kinderfest-23-april", "fete-des-enfants-23-avril", "dia-del-nino-23-de-abril", "dia-das-criancas-23-de-abril", "den-detey-23-aprelya", "festa-dei-bambini-23-aprile", "kinderfeest-23-april", "dzien-dziecka-23-kwietnia", "23-nisan", "ertongjie-4-yue-23", "bal-divas-23-april"],
    name: ["Children's Day (April 23)", "Kinderfest 23. April", "Fête des enfants (23 avril)", "Día del Niño (23 de abril)", "Dia das Crianças (23 de abril)", "День детей 23 апреля", "Festa dei bambini (23 aprile)", "Kinderfeest 23 april", "Dzień Dziecka 23 kwietnia", "23 Nisan", "4月23日儿童节", "बाल दिवस (23 अप्रैल)"],
    h1: ["Children's Day (April 23) Coloring Pages", "Ausmalbilder zum Kinderfest am 23. April", "Coloriages fête des enfants (23 avril)", "Dibujos del Día del Niño (23 de abril)", "Desenhos do Dia das Crianças (23 de abril)", "Раскраски ко Дню детей 23 апреля", "Disegni per la festa dei bambini (23 aprile)", "Kleurplaten Kinderfeest 23 april", "Kolorowanki na Dzień Dziecka 23 kwietnia", "23 Nisan Boyama Sayfaları", "4月23日儿童节涂色页", "बाल दिवस (23 अप्रैल) के रंग भरने के चित्र"],
    intro: [
      "On April 23 Türkiye celebrates Children's Day, and children from many countries join in. Color children holding hands around the globe, a parade with balloons, folk dancers and kites, online or on paper.",
      "Am 23. April feiert die Türkei das Kinderfest, und Kinder aus vielen Ländern feiern mit. Zum Ausmalen: Kinder rund um die Weltkugel, ein Umzug mit Luftballons, Volkstänzer und bunte Drachen – online oder auf Papier.",
      "Le 23 avril, la Turquie célèbre la fête des enfants avec des enfants de nombreux pays. À colorier : une ronde autour du globe, un défilé avec des ballons, des danses folkloriques et des cerfs-volants, en ligne ou sur papier.",
      "El 23 de abril Turquía celebra el Día del Niño, con niños de muchos países. Colorea un corro alrededor del globo terráqueo, un desfile con globos, bailes tradicionales y cometas, en línea o en papel.",
      "No dia 23 de abril a Turquia comemora o Dia das Crianças, com crianças de muitos países. Pinte uma roda em volta do globo, um desfile com balões, danças típicas e pipas, online ou no papel.",
      "23 апреля в Турции отмечают День детей, и в празднике участвуют ребята из многих стран. Раскрась хоровод вокруг глобуса, шествие с шарами, народные танцы и воздушных змеев — онлайн или на бумаге.",
      "Il 23 aprile la Turchia celebra la festa dei bambini, insieme a bambini di tanti paesi. Colora un girotondo intorno al mondo, una sfilata con i palloncini, balli popolari e aquiloni, online o su carta.",
      "Op 23 april viert Turkije Kinderfeest, samen met kinderen uit veel landen. Kleur kinderen hand in hand rond de wereldbol, een optocht met ballonnen, volksdansers en vliegers, online of op papier.",
      "23 kwietnia Turcja obchodzi Dzień Dziecka razem z dziećmi z wielu krajów. Pokoloruj dzieci trzymające się za ręce wokół globusa, paradę z balonami, tańce ludowe i latawce, online lub na papierze.",
      "23 Nisan Ulusal Egemenlik ve Çocuk Bayramı için boyama sayfaları: dünyanın etrafında el ele tutuşan çocuklar, balonlu geçit töreni, halk oyunları ve uçurtmalar. Çevrimiçi boya ya da sınıf ve anaokulu etkinlikleri için yazdır.",
      "4月23日是土耳其的儿童节，许多国家的孩子一起庆祝。给围着地球手拉手的孩子、拿着气球的游行、民族舞和风筝涂上颜色吧，在线或纸上都可以。",
      "23 अप्रैल को तुर्किये में बाल दिवस मनाया जाता है, और कई देशों के बच्चे इसमें शामिल होते हैं। दुनिया के चारों ओर हाथ थामे बच्चे, गुब्बारों वाली परेड, लोकनृत्य और पतंगें रंगें, ऑनलाइन या कागज़ पर।",
    ],
  },
};

const META = {
  winter: { emoji: "❄️", name: "Winter", season: "winter", subjects: [
    "child sledding down a snowy hill", "children having a snowball fight", "big snowflake with beautiful patterns",
    "cozy cottage covered in snow", "child ice skating with a scarf and mittens", "wool hat, mittens and winter boots"] },
  ramadan: { emoji: "🌙", name: "Ramadan", season: "ramadan", subjects: [
    "crescent moon with stars and hanging lanterns", "mosque with a dome and minarets under a crescent moon", "decorated Ramadan lantern with a candle",
    "iftar table with soup, dates and bread", "Ramadan drummer walking through a village at night", "children sharing a bowl of candies at Eid"] },
  childrensday: { emoji: "🎈", name: "Children's Day (April 23)", season: "childrensday", subjects: [
    "children holding hands around a big globe", "happy children in a parade with balloons", "children dancing in folk costumes",
    "children flying kites on a spring day", "children singing together on a stage with flowers", "happy girl and boy with a bunch of balloons"] },
};
for (const m of Object.values(META)) m.seasonal = true;

// [English subject, de, fr, es, pt, ru, it, nl, pl, tr, zh, hi]
const LABELS = [
  // winter
  ["child sledding down a snowy hill", "Kind fährt Schlitten", "Enfant qui fait de la luge", "Niño en trineo por la nieve", "Criança descendo de trenó", "Ребёнок катится на санках", "Bambino sullo slittino", "Kind op de slee", "Dziecko na sankach", "Kızakla kayan çocuk", "滑雪橇的小朋友", "बर्फ़ पर स्लेज चलाता बच्चा"],
  ["children having a snowball fight", "Kinder bei der Schneeballschlacht", "Enfants qui font une bataille de boules de neige", "Niños en una guerra de bolas de nieve", "Crianças na guerra de bolas de neve", "Дети играют в снежки", "Bambini che giocano a palle di neve", "Kinderen houden een sneeuwballengevecht", "Dzieci rzucają się śnieżkami", "Kartopu oynayan çocuklar", "打雪仗的孩子们", "बर्फ़ के गोलों से खेलते बच्चे"],
  ["big snowflake with beautiful patterns", "Große Schneeflocke mit Mustern", "Grand flocon de neige à motifs", "Gran copo de nieve con dibujos", "Grande floco de neve com desenhos", "Большая узорная снежинка", "Grande fiocco di neve decorato", "Grote sneeuwvlok met patronen", "Duży płatek śniegu ze wzorami", "Desenli büyük kar tanesi", "带花纹的大雪花", "सुंदर नक्काशी वाला बड़ा हिमकण"],
  ["cozy cottage covered in snow", "Gemütliches Häuschen im Schnee", "Petite maison sous la neige", "Casita cubierta de nieve", "Casinha coberta de neve", "Уютный домик под снегом", "Casetta coperta di neve", "Knus huisje in de sneeuw", "Przytulny domek pod śniegiem", "Karla kaplı şirin ev", "被雪覆盖的温暖小屋", "बर्फ़ से ढका प्यारा घर"],
  ["child ice skating with a scarf and mittens", "Kind beim Schlittschuhlaufen", "Enfant qui patine sur la glace", "Niño patinando sobre hielo", "Criança patinando no gelo", "Ребёнок катается на коньках", "Bambino che pattina sul ghiaccio", "Kind op de schaats", "Dziecko na łyżwach", "Buz pateni yapan çocuk", "溜冰的小朋友", "आइस स्केटिंग करता बच्चा"],
  ["wool hat, mittens and winter boots", "Mütze, Handschuhe und Winterstiefel", "Bonnet, moufles et bottes d'hiver", "Gorro, manoplas y botas de invierno", "Gorro, luvas e botas de inverno", "Шапка, варежки и зимние сапожки", "Berretto, muffole e stivali invernali", "Muts, wanten en winterlaarzen", "Czapka, rękawiczki i zimowe buty", "Bere, eldiven ve kışlık botlar", "毛线帽、手套和雪地靴", "ऊनी टोपी, दस्ताने और जूते"],
  // ramadan
  ["crescent moon with stars and hanging lanterns", "Mondsichel mit Sternen und Laternen", "Croissant de lune, étoiles et lanternes", "Luna creciente con estrellas y farolillos", "Lua crescente com estrelas e lanternas", "Полумесяц со звёздами и фонариками", "Falce di luna con stelle e lanterne", "Maansikkel met sterren en lantaarns", "Półksiężyc z gwiazdami i lampionami", "Hilal, yıldızlar ve fenerler", "新月、星星和灯笼", "चाँद, तारे और लालटेन"],
  ["mosque with a dome and minarets under a crescent moon", "Moschee mit Kuppel und Minaretten", "Mosquée avec coupole et minarets", "Mezquita con cúpula y minaretes", "Mesquita com cúpula e minaretes", "Мечеть с куполом и минаретами", "Moschea con cupola e minareti", "Moskee met koepel en minaretten", "Meczet z kopułą i minaretami", "Kubbeli ve minareli cami", "有圆顶和宣礼塔的清真寺", "गुंबद और मीनारों वाली मस्जिद"],
  ["decorated Ramadan lantern with a candle", "Verzierte Ramadan-Laterne", "Lanterne de Ramadan décorée", "Farol de Ramadán decorado", "Lanterna de Ramadã decorada", "Украшенный фонарь Рамадана", "Lanterna di Ramadan decorata", "Versierde ramadanlantaarn", "Ozdobny lampion ramadanowy", "Süslü Ramazan feneri", "精美的斋月灯笼", "सजी हुई रमज़ान की लालटेन"],
  ["iftar table with soup, dates and bread", "Iftar-Tisch mit Suppe, Datteln und Brot", "Table de l'iftar avec soupe, dattes et pain", "Mesa de iftar con sopa, dátiles y pan", "Mesa de iftar com sopa, tâmaras e pão", "Стол для ифтара: суп, финики и хлеб", "Tavola dell'iftar con zuppa, datteri e pane", "Iftartafel met soep, dadels en brood", "Stół na iftar: zupa, daktyle i chleb", "Çorba, hurma ve pideli iftar sofrası", "有汤、椰枣和面饼的开斋饭", "सूप, खजूर और रोटी वाला इफ़्तार"],
  ["Ramadan drummer walking through a village at night", "Ramadan-Trommler in der Nacht", "Tambour du Ramadan dans la nuit", "Tamborilero de Ramadán por la noche", "Tocador de tambor do Ramadã à noite", "Барабанщик Рамадана ночью", "Tamburino del Ramadan di notte", "Ramadantrommelaar in de nacht", "Ramadanowy dobosz nocą", "Ramazan davulcusu", "夜里的斋月鼓手", "रात में रमज़ान का ढोलकिया"],
  ["children sharing a bowl of candies at Eid", "Kinder teilen Süßigkeiten zum Zuckerfest", "Enfants qui partagent les bonbons de l'Aïd", "Niños compartiendo dulces en el Eid", "Crianças dividindo doces no Eid", "Дети делятся конфетами на Ураза-байрам", "Bambini che condividono i dolci dell'Eid", "Kinderen delen snoep met het Suikerfeest", "Dzieci dzielą się słodyczami na Id al-Fitr", "Bayram şekeri paylaşan çocuklar", "开斋节分享糖果的孩子们", "ईद पर मिठाई बाँटते बच्चे"],
  // 23 April
  ["children holding hands around a big globe", "Kinder Hand in Hand um die Weltkugel", "Ronde d'enfants autour du globe", "Niños de la mano alrededor del mundo", "Crianças de mãos dadas em volta do globo", "Дети держатся за руки вокруг глобуса", "Girotondo di bambini intorno al mondo", "Kinderen hand in hand rond de wereldbol", "Dzieci trzymają się za ręce wokół globusa", "Dünyanın etrafında el ele çocuklar", "围着地球手拉手的孩子们", "दुनिया के चारों ओर हाथ थामे बच्चे"],
  ["happy children in a parade with balloons", "Kinderumzug mit Luftballons", "Défilé d'enfants avec des ballons", "Desfile de niños con globos", "Desfile de crianças com balões", "Дети на шествии с шариками", "Sfilata di bambini con i palloncini", "Kinderoptocht met ballonnen", "Parada dzieci z balonami", "Balonlarla geçit töreni yapan çocuklar", "拿着气球游行的孩子们", "गुब्बारों के साथ परेड करते बच्चे"],
  ["children dancing in folk costumes", "Kinder tanzen in Tracht", "Enfants qui dansent en costume folklorique", "Niños bailando con trajes típicos", "Crianças dançando com trajes típicos", "Дети танцуют в народных костюмах", "Bambini che ballano in costume tradizionale", "Kinderen dansen in klederdracht", "Dzieci tańczą w strojach ludowych", "Halk oyunları oynayan çocuklar", "穿民族服装跳舞的孩子们", "लोकनृत्य करते बच्चे"],
  ["children flying kites on a spring day", "Kinder lassen Drachen steigen", "Enfants avec des cerfs-volants", "Niños volando cometas", "Crianças soltando pipas", "Дети запускают воздушных змеев", "Bambini che fanno volare gli aquiloni", "Kinderen laten vliegers op", "Dzieci puszczają latawce", "Uçurtma uçuran çocuklar", "春天放风筝的孩子们", "पतंग उड़ाते बच्चे"],
  ["children singing together on a stage with flowers", "Kinder singen auf der Bühne", "Enfants qui chantent sur scène", "Niños cantando en el escenario", "Crianças cantando no palco", "Дети поют на сцене", "Bambini che cantano sul palco", "Kinderen zingen op het podium", "Dzieci śpiewają na scenie", "Sahnede şarkı söyleyen çocuklar", "在舞台上唱歌的孩子们", "मंच पर गाते बच्चे"],
  ["happy girl and boy with a bunch of balloons", "Mädchen und Junge mit Luftballons", "Fille et garçon avec des ballons", "Niña y niño con globos", "Menina e menino com balões", "Девочка и мальчик с шариками", "Bambina e bambino con i palloncini", "Meisje en jongen met ballonnen", "Dziewczynka i chłopiec z balonami", "Balonlu kız ve erkek çocuk", "拿着气球的女孩和男孩", "गुब्बारों के साथ लड़की और लड़का"],
];

// Hub section heading per season.
const HEADING = {
  winter: ["❄️ Winter", "❄️ Winter", "❄️ Hiver", "❄️ Invierno", "❄️ Inverno", "❄️ Зима", "❄️ Inverno", "❄️ Winter", "❄️ Zima", "❄️ Kış", "❄️ 冬天", "❄️ सर्दी"],
  ramadan: ["🌙 Ramadan & Eid", "🌙 Ramadan & Zuckerfest", "🌙 Ramadan et Aïd", "🌙 Ramadán y Eid", "🌙 Ramadã e Eid", "🌙 Рамадан", "🌙 Ramadan ed Eid", "🌙 Ramadan en Suikerfeest", "🌙 Ramadan", "🌙 Ramazan ve Bayram", "🌙 斋月与开斋节", "🌙 रमज़ान और ईद"],
  childrensday: ["🎈 Children's Day (April 23)", "🎈 Kinderfest 23. April", "🎈 Fête des enfants (23 avril)", "🎈 Día del Niño (23 de abril)", "🎈 Dia das Crianças (23 de abril)", "🎈 День детей 23 апреля", "🎈 Festa dei bambini (23 aprile)", "🎈 Kinderfeest 23 april", "🎈 Dzień Dziecka 23 kwietnia", "🎈 23 Nisan Çocuk Bayramı", "🎈 4月23日儿童节", "🎈 बाल दिवस (23 अप्रैल)"],
};

module.exports = { TOPICS, META, LABELS, HEADING };
