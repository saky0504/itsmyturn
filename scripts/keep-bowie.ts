/**
 * David Bowie 정식만 남기기
 */
import { runKeepOfficial } from './keep-official';

const OFFICIAL = new Set([
  // 스튜디오 앨범
  '32337',   // David Bowie (1967)
  '50884',   // David Bowie (1969, Space Oddity)
  '1929',    // The Man Who Sold The World
  '1718',    // Hunky Dory
  '1561',    // Ziggy Stardust
  '2162',    // Aladdin Sane
  '22208',   // Pinups
  '20141',   // Diamond Dogs
  '20174',   // Young Americans
  '22420',   // Station To Station
  '22382',   // Low
  '22294',   // "Heroes"
  '22318',   // Lodger
  '30425',   // Scary Monsters
  '48753',   // Let's Dance
  '49182',   // Tonight
  '49487',   // Black Tie White Noise
  '51483',   // The Buddha Of Suburbia
  '22350',   // 1. Outside
  '49746',   // Earthling
  '49724',   // Hours...
  '49879',   // Heathen
  '49895',   // Reality
  '530238',  // The Next Day
  '939598',  // ★ Blackstar
  '603639',  // Toy

  // 공식 라이브
  '43605',   // David Live
  '30403',   // Stage
  '51498',   // Live Santa Monica '72
  '20155',   // Ziggy Stardust - The Motion Picture
  '1157343', // Live Nassau Coliseum '76
  '1195600', // Cracked Actor (Live LA '74)
  '1386218', // Welcome To The Blackout (London '78)
  '1794961', // I'm Only Dancing (Soul Tour 74)
  '403589',  // A Reality Tour
  '1004729', // Glastonbury 2000
  '3536987', // Live In Berlin [1978]

  // 공식 컴필
  '22239',   // ChangesOneBowie
  '51438',   // Sound + Vision
  '54134',   // Bowie At The Beeb (BBC Sessions)
  '49791',   // The Best Of Bowie
  '759711',  // Nothing Has Changed
  '1795760', // Changesnowbowie (RSD)
  '1088374', // Legacy

  // 공식 박스셋
  '890528',  // Five Years 1969-1973
  '1062538', // Who Can I Be Now? 1974-1976
  '1244579', // A New Career In A New Town 1977-1982
  '1437180', // Loving The Alien 1983-1988
  '2395924', // Brilliant Adventure 1992-2001

  // OST / 콜라보
  '49334',   // Labyrinth (OST)
  '233317',  // "Low" Symphony (Philip Glass 콜라보)
]);

runKeepOfficial({
  artistPattern: '%David Bowie%',
  artistTag: 'David Bowie',
  officialMasters: OFFICIAL,
  noMasterPolicy: 'delete',
}).catch(console.error);
