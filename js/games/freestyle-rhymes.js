/*
 * Freestyle: rhyme families (data file, loads before freestyle.js).
 * One family per line, words separated by spaces. Every word in a line should rhyme with
 * every other word in it, because each couplet takes two random words from one line.
 * Add lines freely. Lines with fewer than 2 words are ignored. '#' lines are comments.
 */
(function () {
  'use strict';

  const RAW = `
flow go show know slow glow throw grow snow pro dough toe below
day way play stay say pay away today okay display delay spray weigh gray
night light right fight sight bright tight flight might height white write bite kite
time rhyme climb prime crime dime chime lime
game name fame same flame claim frame shame aim came blame
heat beat street feet seat sweet meet treat repeat complete elite defeat
mind find kind grind blind behind signed designed rewind remind
cold gold bold old hold told fold sold controlled
fire higher wire tire desire inspire entire flyer
dream team stream scheme seem beam cream extreme supreme redeem theme
rain pain chain brain train lane gain plain main remain champagne explain insane
real deal feel steel meal wheel heal reveal appeal kneel
cash flash crash stash splash dash clash smash
money honey funny sunny bunny
crown down town clown frown brown gown drown
star car far bar guitar scar jar superstar bizarre
king ring bring thing sing swing string wing spring sting
top drop stop shop pop hop chop crop flop
fly sky high try why guy eye lie cry dry buy goodbye supply deny
cool school pool rule fool tool drool
heart start part art smart chart apart cart dart
soul goal roll hole control whole bowl role stroll patrol
pen ten then when again men den
back track black stack attack crack pack snack lack
hood good could should wood stood understood
best rest test chest west nest blessed stressed impressed
love above dove glove shove
lost cost frost crossed tossed
win in spin skin begin within grin thin twin chin
rich switch pitch glitch itch ditch stitch
later greater skater hater elevator creator
power hour tower flower shower sour devour
truth youth booth tooth
free tree me see key degree three agree guarantee sea
true you new crew through blue do view too who
mic like bike strike hike spike
flex checks decks specs wrecks
boss toss loss cross sauce floss
house mouse spouse
phone home zone stone alone throne bone known grown tone own
hustle muscle tussle bustle
city pity gritty witty
voice choice rejoice
mood food dude crude attitude rude
ice nice price dice twice slice advice
fast last past blast cast vast
pace face space race place base case chase grace
hype type ripe pipe stripe wipe
wave save brave cave grave behave crave
speed need lead feed seed bleed indeed succeed
spot hot not lot got shot plot knot dot
crowd loud proud cloud allowed
run fun sun done one won ton
stage page cage rage age wage engage
gift lift shift drift swift
block clock lock rock shock knock stock sock
bank thank tank drank prank rank
moon soon tune noon spoon June balloon cartoon
wild child mild styled smiled
dance chance glance stance advance romance
word heard bird third nerd blurred
verse worse purse curse nurse reverse universe
loop hoop group soup troop scoop
bounce ounce pounce announce
fresh mesh flesh
hear here clear fear near year career dear
ghost most coast toast boast host post
sweat bet set get wet regret threat debt yet
bread said head red bed led instead
sleep deep keep creep sheep weep
taste waste paste chased based
hands stands bands demands lands
ink think drink pink link blink sink
bars stars cars guitars scars
beef chief leaf grief relief thief
call all ball fall wall tall small hall
style while mile smile pile file
ready steady already
chill still will skill thrill hill bill fill
pride ride side wide inside guide tide slide hide
cheese please knees breeze keys freeze trees
plate great late state straight weight wait date
note boat quote wrote float goat vote
learn burn turn earn return concern
dark park mark spark shark bark
nation station creation vacation sensation
motion ocean potion notion emotion devotion
clean scene mean green queen machine between
sound found ground around bound pound
dollar holler collar scholar
pressure measure treasure pleasure
storm form warm swarm
rap cap map snap trap clap lap gap nap
gang sang slang rang hang
brick quick trick stick kick sick pick slick thick
`;

  const A = GameHub.assets.freestyle = GameHub.assets.freestyle || {};
  A.rhymes = RAW.split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => Array.from(new Set(line.split(/\s+/))))
    .filter((words) => words.length >= 2);
})();
