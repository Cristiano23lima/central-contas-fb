export const LANGUAGES = {
  pt: 'Português',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano'
};

export const PAGE_CATEGORIES = [
  { key: 'shopping', en: 'Shopping & retail', pt: 'Compras e varejo', es: 'Compras y venta minorista', fr: 'Shopping et vente au détail', it: 'Shopping e vendita al dettaglio' },
  { key: 'ecommerce', en: 'E-commerce website', pt: 'Site de e-commerce', es: 'Sitio web de comercio electrónico', fr: 'Site e-commerce', it: 'Sito e-commerce' },
  { key: 'clothing', en: 'Clothing store', pt: 'Loja de roupas', es: 'Tienda de ropa', fr: 'Magasin de vêtements', it: 'Negozio di abbigliamento' },
  { key: 'restaurant', en: 'Restaurant', pt: 'Restaurante', es: 'Restaurante', fr: 'Restaurant', it: 'Ristorante' },
  { key: 'food', en: 'Food & beverage company', pt: 'Empresa de alimentos e bebidas', es: 'Empresa de alimentos y bebidas', fr: 'Entreprise agroalimentaire', it: 'Azienda alimentare' },
  { key: 'health_beauty', en: 'Health/beauty', pt: 'Saúde/beleza', es: 'Salud/belleza', fr: 'Santé/beauté', it: 'Salute/bellezza' },
  { key: 'fitness', en: 'Gym/Physical fitness center', pt: 'Academia/Centro de fitness', es: 'Gimnasio/Centro de fitness', fr: 'Salle de sport/Centre de fitness', it: 'Palestra/Centro fitness' },
  { key: 'automotive', en: 'Automotive', pt: 'Automotivo', es: 'Automotriz', fr: 'Automobile', it: 'Automotive' },
  { key: 'home_decor', en: 'Home decor', pt: 'Decoração de interiores', es: 'Decoración del hogar', fr: 'Décoration intérieure', it: 'Arredamento' },
  { key: 'jewelry', en: 'Jewelry/watches', pt: 'Joias/relógios', es: 'Joyería/relojes', fr: 'Bijoux/montres', it: 'Gioielli/orologi' },
  { key: 'education', en: 'Education', pt: 'Educação', es: 'Educación', fr: 'Éducation', it: 'Istruzione' },
  { key: 'consulting', en: 'Consulting agency', pt: 'Agência de consultoria', es: 'Agencia de consultoría', fr: 'Agence de conseil', it: 'Agenzia di consulenza' },
  { key: 'marketing', en: 'Marketing agency', pt: 'Agência de marketing', es: 'Agencia de marketing', fr: 'Agence marketing', it: 'Agenzia di marketing' },
  { key: 'software', en: 'Software company', pt: 'Empresa de software', es: 'Empresa de software', fr: 'Éditeur de logiciels', it: 'Azienda software' },
  { key: 'real_estate', en: 'Real estate', pt: 'Imobiliária', es: 'Inmobiliaria', fr: 'Immobilier', it: 'Immobiliare' },
  { key: 'travel', en: 'Travel agency', pt: 'Agência de viagens', es: 'Agencia de viajes', fr: 'Agence de voyages', it: 'Agenzia di viaggi' },
  { key: 'pet', en: 'Pet service', pt: 'Serviços para pets', es: 'Servicios para mascotas', fr: 'Services pour animaux', it: 'Servizi per animali' },
  { key: 'photography', en: 'Photographer', pt: 'Fotógrafo', es: 'Fotógrafo', fr: 'Photographe', it: 'Fotografo' },
  { key: 'local_business', en: 'Local business', pt: 'Negócio local', es: 'Negocio local', fr: 'Commerce local', it: 'Attività locale' },
  { key: 'product', en: 'Product/service', pt: 'Produto/serviço', es: 'Producto/servicio', fr: 'Produit/service', it: 'Prodotto/servizio' },
];

function categoryGroup(key) {
  if (['shopping', 'ecommerce', 'clothing', 'jewelry'].includes(key)) return 'shopping';
  if (['restaurant', 'food'].includes(key)) return 'food';
  if (['health_beauty', 'fitness'].includes(key)) return 'health';
  if (['consulting', 'marketing', 'software', 'education'].includes(key)) return 'services';
  return 'general';
}

const POSTS = {
  en: {
    shopping: [
      'New arrivals just dropped! Check out our latest collection.',
      'Fresh styles for the new season. Shop now!',
      'Quality products at unbeatable prices. Discover more.',
      'Your next favorite find is waiting for you.',
      'Limited edition items now available. Don\'t miss out!',
      'We\'ve got something special for you today.',
      'Free shipping on orders over $50! Shop now.',
      'Our best-sellers are back in stock!',
      'Handpicked selections just for you.',
      'New week, new deals. Explore our collection.'
    ],
    food: [
      'Today\'s special is absolutely delicious! Come try it.',
      'Fresh ingredients, amazing flavors. Visit us today!',
      'Our chef has prepared something special for you.',
      'Craving something delicious? We\'ve got you covered.',
      'New menu items you won\'t want to miss!',
      'From our kitchen to your table with love.',
      'The perfect meal for any occasion. Reserve now!',
      'Taste the difference quality ingredients make.',
      'Weekly specials are here! Come and enjoy.',
      'Nothing brings people together like great food.'
    ],
    health: [
      'Your wellness journey starts here.',
      'Discover our latest products for a healthier you.',
      'Self-care isn\'t selfish, it\'s necessary.',
      'Feel confident, feel beautiful. Try our new line!',
      'Transform your routine with our expert tips.',
      'Because you deserve to feel your best every day.',
      'New treatments available! Book your appointment.',
      'Healthy habits start with the right products.',
      'Glow from the inside out. Shop our favorites.',
      'Your health is your greatest investment.'
    ],
    services: [
      'Let us help you take your business to the next level.',
      'Expert solutions tailored to your needs.',
      'We\'re here to make your life easier.',
      'Professional results you can count on.',
      'Schedule your free consultation today!',
      'Turning your ideas into reality since day one.',
      'Your success is our priority.',
      'The right partner makes all the difference.',
      'Innovation meets excellence. Learn more.',
      'Ready to grow? Let\'s talk!'
    ],
    general: [
      'Big things are coming! Stay tuned.',
      'Thank you for being part of our community!',
      'Exciting news coming soon. Follow us!',
      'We love what we do, and it shows.',
      'Your support means the world to us.',
      'Here\'s to new beginnings and great adventures!',
      'Follow our page for exclusive updates.',
      'We\'re just getting started!',
      'Something amazing is on the way.',
      'Together we can achieve anything!'
    ]
  },
  pt: {
    shopping: [
      'Novidades acabaram de chegar! Confira nossa coleção.',
      'Estilos frescos para a nova temporada. Compre agora!',
      'Produtos de qualidade com preços imbatíveis.',
      'Seu próximo item favorito está te esperando.',
      'Edição limitada agora disponível. Não perca!',
      'Preparamos algo especial para você hoje.',
      'Frete grátis em compras acima de R$99!',
      'Nossos mais vendidos voltaram ao estoque!',
      'Seleções escolhidas a dedo para você.',
      'Semana nova, ofertas novas. Explore nossa coleção.'
    ],
    food: [
      'O especial de hoje está delicioso! Venha experimentar.',
      'Ingredientes frescos, sabores incríveis. Visite-nos!',
      'Nosso chef preparou algo especial para você.',
      'Com vontade de algo delicioso? Temos o que você procura.',
      'Novos itens no cardápio que você vai amar!',
      'Da nossa cozinha para a sua mesa, com carinho.',
      'A refeição perfeita para qualquer ocasião. Reserve agora!',
      'Sinta a diferença que ingredientes de qualidade fazem.',
      'Promoções da semana estão aqui! Venha aproveitar.',
      'Nada une as pessoas como uma boa comida.'
    ],
    health: [
      'Sua jornada de bem-estar começa aqui.',
      'Descubra nossos produtos para uma vida mais saudável.',
      'Autocuidado não é egoísmo, é necessidade.',
      'Sinta-se confiante, sinta-se bonita. Experimente!',
      'Transforme sua rotina com nossas dicas.',
      'Porque você merece se sentir bem todos os dias.',
      'Novos tratamentos disponíveis! Agende já.',
      'Hábitos saudáveis começam com os produtos certos.',
      'Brilhe de dentro para fora. Confira nossos favoritos.',
      'Sua saúde é seu maior investimento.'
    ],
    services: [
      'Deixe-nos ajudar a levar seu negócio ao próximo nível.',
      'Soluções especializadas sob medida para você.',
      'Estamos aqui para facilitar sua vida.',
      'Resultados profissionais com os quais você pode contar.',
      'Agende sua consultoria gratuita hoje!',
      'Transformando suas ideias em realidade.',
      'Seu sucesso é nossa prioridade.',
      'O parceiro certo faz toda a diferença.',
      'Inovação encontra excelência. Saiba mais.',
      'Pronto para crescer? Vamos conversar!'
    ],
    general: [
      'Grandes novidades estão chegando! Fique ligado.',
      'Obrigado por fazer parte da nossa comunidade!',
      'Novidades empolgantes em breve. Siga-nos!',
      'Amamos o que fazemos, e isso se reflete.',
      'Seu apoio significa o mundo para nós.',
      'Brindemos a novos começos e grandes aventuras!',
      'Siga nossa página para atualizações exclusivas.',
      'Estamos apenas começando!',
      'Algo incrível está a caminho.',
      'Juntos podemos conquistar qualquer coisa!'
    ]
  },
  es: {
    shopping: [
      '¡Nuevas llegadas! Descubre nuestra última colección.',
      'Estilos frescos para la nueva temporada. ¡Compra ahora!',
      'Productos de calidad a precios inmejorables.',
      'Tu próximo hallazgo favorito te está esperando.',
      '¡Edición limitada ahora disponible! No te lo pierdas.',
      'Hoy tenemos algo especial para ti.',
      '¡Envío gratis en pedidos superiores a $50!',
      '¡Nuestros más vendidos están de vuelta!',
      'Selecciones escogidas especialmente para ti.',
      'Nueva semana, nuevas ofertas. Explora nuestra colección.'
    ],
    food: [
      '¡El especial de hoy está delicioso! Ven a probarlo.',
      'Ingredientes frescos, sabores increíbles. ¡Visítanos!',
      'Nuestro chef ha preparado algo especial para ti.',
      '¿Antojo de algo delicioso? Te tenemos cubierto.',
      '¡Nuevos platos que no querrás perderte!',
      'De nuestra cocina a tu mesa, con amor.',
      '¡La comida perfecta para cualquier ocasión! Reserva ahora.',
      'Siente la diferencia que hacen los ingredientes de calidad.',
      '¡Las ofertas semanales están aquí! Ven a disfrutar.',
      'Nada une a la gente como una buena comida.'
    ],
    health: [
      'Tu camino hacia el bienestar comienza aquí.',
      'Descubre nuestros productos para una vida más saludable.',
      'El autocuidado no es egoísmo, es necesario.',
      '¡Siéntete segura, siéntete hermosa! Prueba nuestra línea.',
      'Transforma tu rutina con nuestros consejos expertos.',
      'Porque mereces sentirte bien todos los días.',
      '¡Nuevos tratamientos disponibles! Agenda tu cita.',
      'Los hábitos saludables empiezan con los productos adecuados.',
      'Brilla desde adentro hacia afuera.',
      'Tu salud es tu mayor inversión.'
    ],
    services: [
      'Déjanos ayudarte a llevar tu negocio al siguiente nivel.',
      'Soluciones expertas adaptadas a tus necesidades.',
      'Estamos aquí para hacerte la vida más fácil.',
      'Resultados profesionales en los que puedes confiar.',
      '¡Agenda tu consulta gratuita hoy!',
      'Convirtiendo tus ideas en realidad desde el día uno.',
      'Tu éxito es nuestra prioridad.',
      'El socio adecuado marca la diferencia.',
      'Innovación y excelencia. Conoce más.',
      '¿Listo para crecer? ¡Hablemos!'
    ],
    general: [
      '¡Se vienen grandes cosas! Mantente atento.',
      '¡Gracias por ser parte de nuestra comunidad!',
      'Noticias emocionantes muy pronto. ¡Síguenos!',
      'Amamos lo que hacemos, y se nota.',
      'Tu apoyo significa el mundo para nosotros.',
      '¡Por nuevos comienzos y grandes aventuras!',
      'Sigue nuestra página para novedades exclusivas.',
      '¡Apenas estamos comenzando!',
      'Algo increíble está en camino.',
      '¡Juntos podemos lograr cualquier cosa!'
    ]
  },
  fr: {
    shopping: [
      'Nouveautés fraîchement arrivées ! Découvrez notre collection.',
      'Des styles frais pour la nouvelle saison. Achetez maintenant !',
      'Produits de qualité à des prix imbattables.',
      'Votre prochaine trouvaille vous attend.',
      'Édition limitée maintenant disponible. Ne manquez pas !',
      'Nous avons quelque chose de spécial pour vous aujourd\'hui.',
      'Livraison gratuite dès 50€ d\'achat !',
      'Nos best-sellers sont de retour en stock !',
      'Sélections choisies spécialement pour vous.',
      'Nouvelle semaine, nouvelles offres. Explorez notre collection.'
    ],
    food: [
      'Le plat du jour est absolument délicieux ! Venez goûter.',
      'Ingrédients frais, saveurs incroyables. Rendez-nous visite !',
      'Notre chef a préparé quelque chose de spécial pour vous.',
      'Envie de quelque chose de délicieux ? On s\'en occupe.',
      'Nouveaux plats à ne pas manquer !',
      'De notre cuisine à votre table, avec amour.',
      'Le repas parfait pour toute occasion. Réservez maintenant !',
      'Goûtez la différence que font les ingrédients de qualité.',
      'Les offres de la semaine sont arrivées !',
      'Rien ne rassemble les gens comme un bon repas.'
    ],
    health: [
      'Votre parcours bien-être commence ici.',
      'Découvrez nos produits pour une vie plus saine.',
      'Prendre soin de soi n\'est pas égoïste, c\'est essentiel.',
      'Sentez-vous belle, sentez-vous confiante. Essayez !',
      'Transformez votre routine avec nos conseils experts.',
      'Parce que vous méritez de vous sentir bien chaque jour.',
      'Nouveaux soins disponibles ! Prenez rendez-vous.',
      'Les bonnes habitudes commencent avec les bons produits.',
      'Rayonnez de l\'intérieur. Découvrez nos favoris.',
      'Votre santé est votre plus grand investissement.'
    ],
    services: [
      'Laissez-nous vous aider à développer votre entreprise.',
      'Solutions expertes adaptées à vos besoins.',
      'Nous sommes là pour vous simplifier la vie.',
      'Des résultats professionnels sur lesquels vous pouvez compter.',
      'Planifiez votre consultation gratuite aujourd\'hui !',
      'Transformer vos idées en réalité depuis le premier jour.',
      'Votre succès est notre priorité.',
      'Le bon partenaire fait toute la différence.',
      'Innovation et excellence. En savoir plus.',
      'Prêt à grandir ? Parlons-en !'
    ],
    general: [
      'De grandes choses arrivent ! Restez à l\'écoute.',
      'Merci de faire partie de notre communauté !',
      'Des nouvelles passionnantes bientôt. Suivez-nous !',
      'Nous aimons ce que nous faisons, et ça se voit.',
      'Votre soutien compte énormément pour nous.',
      'Aux nouveaux départs et aux grandes aventures !',
      'Suivez notre page pour des mises à jour exclusives.',
      'Nous ne faisons que commencer !',
      'Quelque chose d\'incroyable se prépare.',
      'Ensemble, tout est possible !'
    ]
  },
  it: {
    shopping: [
      'Nuovi arrivi appena arrivati! Scopri la nostra collezione.',
      'Stili freschi per la nuova stagione. Acquista ora!',
      'Prodotti di qualità a prezzi imbattibili.',
      'Il tuo prossimo articolo preferito ti aspetta.',
      'Edizione limitata ora disponibile. Non perdertela!',
      'Oggi abbiamo qualcosa di speciale per te.',
      'Spedizione gratuita per ordini superiori a 50€!',
      'I nostri bestseller sono tornati disponibili!',
      'Selezioni scelte appositamente per te.',
      'Nuova settimana, nuove offerte. Esplora la nostra collezione.'
    ],
    food: [
      'Lo speciale di oggi è assolutamente delizioso! Vieni a provarlo.',
      'Ingredienti freschi, sapori incredibili. Vieni a trovarci!',
      'Il nostro chef ha preparato qualcosa di speciale per te.',
      'Voglia di qualcosa di delizioso? Ci pensiamo noi.',
      'Nuovi piatti da non perdere!',
      'Dalla nostra cucina alla tua tavola, con amore.',
      'Il pasto perfetto per ogni occasione. Prenota ora!',
      'Assapora la differenza che fanno gli ingredienti di qualità.',
      'Le offerte settimanali sono arrivate! Vieni a gustare.',
      'Niente unisce le persone come un buon pasto.'
    ],
    health: [
      'Il tuo percorso di benessere inizia qui.',
      'Scopri i nostri prodotti per una vita più sana.',
      'Prendersi cura di sé non è egoismo, è necessario.',
      'Sentiti sicura, sentiti bella. Prova la nostra linea!',
      'Trasforma la tua routine con i nostri consigli.',
      'Perché meriti di sentirti al meglio ogni giorno.',
      'Nuovi trattamenti disponibili! Prenota il tuo appuntamento.',
      'Le buone abitudini iniziano con i prodotti giusti.',
      'Risplendi dall\'interno verso l\'esterno.',
      'La tua salute è il tuo più grande investimento.'
    ],
    services: [
      'Lascia che ti aiutiamo a portare la tua attività al livello successivo.',
      'Soluzioni esperte su misura per le tue esigenze.',
      'Siamo qui per semplificarti la vita.',
      'Risultati professionali su cui puoi contare.',
      'Prenota la tua consulenza gratuita oggi!',
      'Trasformiamo le tue idee in realtà dal primo giorno.',
      'Il tuo successo è la nostra priorità.',
      'Il partner giusto fa tutta la differenza.',
      'Innovazione ed eccellenza. Scopri di più.',
      'Pronto a crescere? Parliamone!'
    ],
    general: [
      'Grandi cose in arrivo! Resta sintonizzato.',
      'Grazie per far parte della nostra comunità!',
      'Novità entusiasmanti in arrivo. Seguici!',
      'Amiamo quello che facciamo, e si vede.',
      'Il vostro supporto significa tutto per noi.',
      'Ai nuovi inizi e alle grandi avventure!',
      'Segui la nostra pagina per aggiornamenti esclusivi.',
      'Siamo solo all\'inizio!',
      'Qualcosa di incredibile sta arrivando.',
      'Insieme possiamo raggiungere qualsiasi cosa!'
    ]
  }
};

const COMMENTS = {
  en: [
    'Love this!', 'Amazing!', 'So good!', 'Great work!', 'Absolutely love it!',
    'This is wonderful!', 'Incredible!', 'Well done!', 'Looks fantastic!', 'Beautiful!',
    'Can\'t wait!', 'Awesome!', 'Brilliant!', 'So inspiring!', 'Perfection!'
  ],
  pt: [
    'Adorei!', 'Muito bom!', 'Que legal!', 'Sensacional!', 'Amei!',
    'Incrível!', 'Show!', 'Parabéns!', 'Top demais!', 'Maravilhoso!',
    'Que bacana!', 'Excelente!', 'Lindo!', 'Arrasou!', 'Perfeito!'
  ],
  es: [
    '¡Me encanta!', '¡Increíble!', '¡Qué bueno!', '¡Genial!', '¡Me fascina!',
    '¡Maravilloso!', '¡Espectacular!', '¡Felicidades!', '¡Hermoso!', '¡Fantástico!',
    '¡Qué lindo!', '¡Excelente!', '¡Bravo!', '¡Qué bonito!', '¡Perfecto!'
  ],
  fr: [
    'J\'adore !', 'Magnifique !', 'Trop bien !', 'Super !', 'Incroyable !',
    'Merveilleux !', 'Bravo !', 'Splendide !', 'Fantastique !', 'Génial !',
    'Sublime !', 'Excellent !', 'Très beau !', 'Formidable !', 'Parfait !'
  ],
  it: [
    'Fantastico!', 'Bellissimo!', 'Che bello!', 'Meraviglioso!', 'Stupendo!',
    'Incredibile!', 'Bravo!', 'Magnifico!', 'Spettacolare!', 'Perfetto!',
    'Che meraviglia!', 'Eccezionale!', 'Grandioso!', 'Splendido!', 'Adorabile!'
  ]
};

const SEARCH_TERMS = {
  en: [
    'easy recipes', 'weather forecast', 'today news', 'how to make cake',
    'best movies 2026', 'sports results', 'home decoration', 'cheap travel',
    'how to save money', 'health tips', 'home exercises', 'bread recipe',
    'world facts', 'technology 2026', 'best series', 'how to garden',
    'kitchen organization', 'creative gifts', 'interesting facts', 'cute animals'
  ],
  pt: [
    'receitas fáceis', 'previsão do tempo', 'notícias hoje', 'como fazer bolo',
    'melhores filmes 2026', 'resultado futebol', 'decoração casa', 'viagens baratas',
    'como economizar dinheiro', 'dicas de saúde', 'exercícios em casa', 'receita de pão',
    'curiosidades do mundo', 'tecnologia 2026', 'melhores séries', 'como plantar em casa',
    'organizar cozinha', 'presentes criativos', 'história do Brasil', 'animais curiosos'
  ],
  es: [
    'recetas fáciles', 'pronóstico del tiempo', 'noticias de hoy', 'cómo hacer pastel',
    'mejores películas 2026', 'resultados deportivos', 'decoración del hogar', 'viajes baratos',
    'cómo ahorrar dinero', 'consejos de salud', 'ejercicios en casa', 'receta de pan',
    'curiosidades del mundo', 'tecnología 2026', 'mejores series', 'cómo hacer un jardín',
    'organizar cocina', 'regalos creativos', 'historia mundial', 'animales curiosos'
  ],
  fr: [
    'recettes faciles', 'prévisions météo', 'actualités du jour', 'comment faire un gâteau',
    'meilleurs films 2026', 'résultats sportifs', 'décoration maison', 'voyages pas cher',
    'comment économiser', 'conseils santé', 'exercices maison', 'recette de pain',
    'faits curieux', 'technologie 2026', 'meilleures séries', 'comment jardiner',
    'organiser sa cuisine', 'cadeaux créatifs', 'histoire de France', 'animaux mignons'
  ],
  it: [
    'ricette facili', 'previsioni meteo', 'notizie di oggi', 'come fare una torta',
    'migliori film 2026', 'risultati sportivi', 'decorazione casa', 'viaggi economici',
    'come risparmiare', 'consigli salute', 'esercizi a casa', 'ricetta del pane',
    'curiosità dal mondo', 'tecnologia 2026', 'migliori serie TV', 'come fare giardinaggio',
    'organizzare cucina', 'regali creativi', 'storia italiana', 'animali simpatici'
  ]
};

export function getPostTemplates(lang, categoryKey) {
  const group = categoryGroup(categoryKey || 'general');
  const langPosts = POSTS[lang] || POSTS.en;
  return langPosts[group] || langPosts.general;
}

export function getComments(lang) {
  return COMMENTS[lang] || COMMENTS.en;
}

export function getSearchTerms(lang) {
  return SEARCH_TERMS[lang] || SEARCH_TERMS.en;
}

export function getCategoryLabel(categoryKey, lang) {
  const cat = PAGE_CATEGORIES.find(c => c.key === categoryKey);
  if (!cat) return categoryKey;
  return cat[lang] || cat.en;
}

// A criação de Página digita a categoria no idioma da tela do Facebook, que
// pode ser outro que o idioma das publicações da conta. Categoria livre, fora
// da lista, não tem tradução.
export function getCategoryLabels(categoryKey) {
  const cat = PAGE_CATEGORIES.find(c => c.key === categoryKey);
  return cat ? Object.fromEntries(Object.keys(LANGUAGES).map(lang => [lang, cat[lang] || cat.en])) : undefined;
}
