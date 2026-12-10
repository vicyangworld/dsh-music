/** 汉字 → 拼音首字母表（§3.12 拼音搜索专用，绝不改写展示文本）。
 * 由 scripts/build-pinyin-table.mjs 生成，别手改（数据源 pinyin-pro 3.29.5，MIT，只在构建期用一次）。
 * 客户端 bundle/client/index.js 的 pinyin-table 标记之间嵌的是同一份数据，--check 会比对两边。
 *
 * PINYIN_INITIALS：基本区 U+4E00–U+9FA5 共 20902 个字按码位排成一条字符串，每字一个字母 = 常用读音的首字母；
 * 查不到读音的字用 '*'。
 * PINYIN_ALT：多音字的其它读音的首字母（键 = 码点，值 = 字母串；常用读音不重复记）。
 */

export const PINYIN_INITIALS =
  'ydkqsxhwzssxqbymgcczqpssqbycdscdqldylybsgjgypzjjfgcclzzbwdwzjljpfyynwjjtmyyzwzhflyppqhgccyhynjqyxxgjx*sdsjnjjsmhml*rxyfsnqsyzzqzgqllyjlgyzssecykyyhqwjssggyxyqyjtwkdjhychmyxjtlxjyqbyxdldwrrjjwysrldzjpcbzjjbrcfjlbczstzfxxthtrqgybdlyccscymmrfcyqzpwwjjyfcrwfdfzqpyddwyxkyjawjffxjpdftzyhhycyswccyqsclcxxwzcxnbgnnxbxlzsqsbsjpysyzdhmdzbqbzcwdzzyytzhbtsyyfzgntnxqywqykbphglxgybfmjebjhhgqtjcysxstkzglyckglysmzxyalmeldccxgzyrjxsdltjzcqkcnnjwhjczzcqljststbnxbtyxceqxgkwjyflzqlyhjqspsfxlfpbysxxxydcczylllsjxfhjxpjbcffyabyxbh' +
  'czbjyclwlczggbtssmdtjcxpthyqtgljscjfzkjzjqnlzwlslhdzbwjncjzyzsqnycqyrzcjjwybrtwpyftwexcskdzctbxhyzcayjxzcfbzzmjyxxcdczottbzljwfckszsxfyrlnygmbdthjxsqqccsbxrytsyfbjdztgbcnclcyzzpsacyzqscjcshzqydxlbpjllmqxtydzxsqjtzpxlcglqdcwjbhctdjjsfxyejjtlbgxsxjmyjjqpfzasyjncydjxkjcdjszcbartcclnjqmwnqnclllkbybzzsyhqcltwlccrshllzntylnewyzyxczxxgdkdmtcedeqtsyys*d*d**sd*j*hrwnqlybglxhlgtgxbqjdz*yjsjyjcjmrnymgrcjczgjmzmgxmmryxkjnymsgmzzymklfxmbdtgfbhcjykylpfmdxlqjjsmtqgzsjlqdldgjycalcmzcsdjllnxdjffffjczfmzffpfkhkgdpkxktacjdhhz' +
  'dddrrcfqyjkqccwjdxhwjlyllzgcfcqdsmlzpbjjplsbcjggdckkdezsqcckjgcgkdjtjllzycxklqccgjcltfpcqczgwbjdqydjjbyjhsjddwgfsjgdkccctllpspkjgqjhzzljplgjgjjthjjyjzczmlzlyqbgjwmljkxzdznjqsyzmljlljkywxmkjlhskjgbmclyymkxjqlbmclkmdxxkwyxwslmlpsjqjjqxyqfjtjdxmxxllcrqbsyjbgwy*xggbcyxpjtgpepfgdjgbhbncfjyzjkjkhxqfgqzkfhygkhdkllsdjjxpqykybnqsxqnszswhbsxwhxwbzzxdmndjbsbkbbzklylxgwxjjwaqzmywsjqlcjxxjqwjeqxscwetlzhlyyysdzpyqyzcmtlshtzcfycyxyljsdcjjagyslcllyyysglqqq*ldxzsccccadycjysfsgbfrlszqsbxjpsjwsdrckgjlgdkzjzbdktcsyqpyhstcldj*h' +
  'mxmcgxyzhjdctmhltxzxylamohyjcltyfbqqjbfbdfehtksqhzywwcnxxcdwhhwgyjlegwdmcwgfjhcsntfydolbyghqwesjpwnmlrydzsztxyqpzgcwhhnxpyhshmdqzxztdppbfyhzhhjyfdzwkgkzbldntsxhqeegzxylzmmzyjzgszxhhkhtxexxwylyapsthxdwhzydpxagkydxbynhxkd*jnmyhylpmgocslnzhkxxlbzzlbmlsfbhhgcgyyggbhscyajtywlxtzqcwzydqdqm*gd*llszhlsjzwfyhqswscelqajynytlsxthazgkzzsdhlacqtwwcdgqqtddyzbcchyqzflxpslzygpzsznglydqtbdlxjtctajdkywnsyzljhhdzcwnxyzywmhychhhxhjkzwsxhdyxlyscqydpclyzwmyp*kxyjlkzhtyhaxqsysgxasmchkdscrswjpwxsgzjlwwschs*hsqnhzsngndaqtbaalzzmsst' +
  'dqjcjktscjaxplggjhhgoxzcxpdmmhldgtybysjmxhmrzplxjzckzxshflqxctdhxezfchzccdjtcjyxqhlxdhypjqxnlsyydzozjnyxqezysjyayjkypdgxddxsppyzndlthrhhydxzjjhtcxmctlhbynyhmhzllxnamylllpdcppxhmxdkycyrdltxjchhznxzlcclylnzsxzjzzlnn*lwhyqsnjhxyntttkyjpychhyegkcwtwlgqrlggtgtygyhpyhylqyqgcwyqkpyyyttttlhyhlltyttsplkyzxgtwgpydqqzzdqxskcqnmjjzzbxyqmjrtffbtkhzkbjdjjkdjjtlbwfzpptkqtztgpdwntpjyfalqmkgxfdclzfhzclllladpmxdjhlcclgyhdzfgyddgcyyfgydxkssebdhykdkdkhnaxxybpbyyhxccgabdqyjxdmljcsqzllpchbsxgjyndybyqspqwjlzktddtaccbkzdyzypjzqsjn' +
  'kktknjdjgyepgtlfyqkasdntcyhblgdzhbbydmjragkzyheyybjmcdtyfzjjhgcjpljhldwxjjkytcyksssmtwcttqzlpbszdtwzxgzagyxtywxlhlcpbclloqmmzsslcmbjqsdzkydczxgqjdsmcytzqqlwzqzxssfpktfqmddzdsddtdwfhtdyzjaqjqkypbdjyyxtljhdrqxlxhaydhrjlklytwhllrllrcxylbwsrszzsymkzzhhkyhxksmcsyzgcjpbzbsqlfcxxxnxkxwwmsddyq*ggqmmyhcdcttfgyyhgstttybykjdhkyjbelhdypjqnfxfdqkzhqkzbyjtzbxhfdxbdaswhawajldyjsfhbldnndnqjtjnchxfjsrfwhzfmdrfjyhwzpdjkzyjymfcyznynxfbytfwfwygdbnzzzdnytxzemmqbsqehxfzmbmflzzsrsymjgsxwzjsprydjsjgxhjjgljjynzzjxhgjkymlpeyycxysgqz' +
  'swhwlyrjlpxslcxmfswwkcctnxnynpnjszhdzeptmmwywxyysywlxjqzqxzdclaeelmcpjpclwbxsqhfwwtffjtnqjhjqdxhwlbyzcfjlnlhyyjldxhhycstdywnrjtxywdrmdrqhwqcmfjdyzmhmayxjwmyzqtxdlmrspwwchajbxtgcypxyyrrclmpamgkqjszyjrmyjsnxtplnbappypylxmyzkynldgyjzczhnlmzhhanqmpgwqtzmxxmllhgdzxyhxkrxycjmffxyhjfsbssqlqxndycannmtcjcyprrnytyqnyymbmsxndlylysljnlqysxhmllyzlzjjjkymzcsfbzxxmstbjgnxyzhlsnmcqscyznfzlxbrnnnylmnrtgzqysatswryhyjzmzdhzgzdwybsscskxsyhytsxgcqgxzzbhyxjscrhmkkbscjjyjymkqhzjfnbhmqhysnjnzybknqmclgqhwlsnzswxkhljhyybqcbfcdsxdlds' +
  'pfzfskjjzwzxsddxjseeegjscssmgclxxhwwyllymwwwgydkzjgggtggsycknjwnjpcxbjjtqtjwdsspjxzxnzxwmelbtfsxtllxcljxjjljsxctnswxlahhhyqrwhsycsqrybyaywjejqfwqcqqcjqgxaldbzzyjgkgxpltqyfxjltpadkyqhpmatldpdzkxmtxybhblefxdleegqdymsawhzmlftwyqxlyqzljeeyxbqqffnlyxrdsctgjgxywlkllxqkcctlhjlqmkkzgcyygllljdzgydhzwxpysjbzjdzgyzzhywyfqytyzszyezklymhjjhtsmqwyzlkyywzcsrkqyqltcxwcdrjalwskzwbdcqyncjsrszjlkcdcdtlzzzacqqwzddxyplxcbqjylzlllqdtzjjyjyjzyxnyyynxjxkgdazwyrdljyyyrjlxlldyxjcykywnqcclddnyyykyckczhjxcclgzqjgjwggcqqjysbzzxyjxj*xjf' +
  'zbsbdsfnsfpzxhdwztdmpptflzzbzdmyypqjrsdzsqzsqxbdgcpzjwdwcsqzgmzhzzmwwfybpdgphtmjthzsmmbgzmbzjcfzhfzbbzmqcfmbcmcjxlgpnjbbxgyhyyjgptzgzmqbqdcgybjxlwzkydpdymgcftpfxyztzxdzxtgkmtybbclbjaskytssqyymscxfjeglsllszbqjjjaklyldlycctsxmcwfgkkbqxlllljyxtyltyxytdpjhnhgnkbyqnfjyyzbyyessessgdyhfhwtcjbsdzjtfdmxhcnjzymqwsrxjdzjqptqbbsdjggfbkjbxdgqhmgwjjjgdllthzhhyyyyyhsxwtyyyccbdbpypzyccztjpzywcbdlfwzcwjdxxhyhlhwczxjtcclcdpxdjczczlyxjjsjbhfxwpywxzptdzzbdccjhjhmlxbqxxbylrddgjrrctttgytczwmxfytmmzcwjwxjywcskybzqccttqnhxnkxxkhkf' +
  'htswoccjybcmpzzykbnnzpbthhcdlsyddytyfjpxyngfxbyqxcbhxcbsxtyzdm*ysnxsxlhkmzxlthdhkghxxsshqyhhcjyxglhzxcsnhekdtgqxqypkdheqtykcnymyyypkqyytjxzlthhqtbyqhxbmyhsqckwwyllhcyylnneqxqwmcfbdccmljggxdqktlxkgnqcdgzjwyjjlyhhqdttnwchhxcxwheszjydjccdbqcdgdnyxzdhcqrxcbmztqcbxwgqwyybxhmbymykdyecmkkyaqyngycslfykkqgyssqyshjgjcnxkzycxsbkyxhyylctycxqthysmgscpmmgcccccmtztasmgqzjhklosjylswtmqsyqkdzljqqyplcycztcqqpbbqjzclpkhqcyyxxdtdddsjcxffllchqxmjlwcjcxtspycxndtjshjwxdqqjckxyamylsjhmlalygxcyydmamdqmlmcznnyybzkkyflmchcmlhxrcjjhsy' +
  'lnmtjggzgywjxsrxcwjgjqhqzdqjdzjjzkjkgdzqgjjyjylxzhxcdqhhhestmhlfsbdjsyyshfyssczqlpbdrfrztzdkyyhsctgkwdqzrkmsynbcrxqbjyfbxpzzedzcjykbcjwhyjbqdzywnyszptdkzpfpbaztklqyhbbzpnbptyzzybhnydcpjmmcycqmzjfzzdcmnlfpbplngqjtbttajzpzbbdnjkljqylnbzqhksjznggqsczkyxchpzsnbcgzkddzqanzgjkdntlzldwjljzlywtxndjzjhxyatncbgtzcsskmnjbjytsrwxcpjwjjtkhtzplbhsnjzsyjbwbzyzlstlsbjhdwwqpslmmfbjdlajyzccjtbnnrzwqxcdslqgdsdpdzhjtqqpsqlyyjzlgnhyzlctcbjtktyczjtqkbpjlgmjzdmcsgpynjzjjyyknhrpwszxmtncszzyxhbyhyzaxywkcjdllckjjtjhgcxdxyjyczbywblwq' +
  'cglzgjgqrqcczssbcrpcskydznljsqgxssjmecnstjtpbdlthzwhqwqtzexnqczgwesgssbybstscsjccgbfsdqszlccglllzghzqthcnmjgyzaznmckcstjmmzckbjygqljyjppldxrgzyxccsnhshhdznlchzjjcddcbcjxlbfqbczzwpqdnhxljcthqzjgylnlszzpcjdscqqhjqkdxkpbajyemsmjtzdxlcjyryynhjbngzzkmjxltbsllrtpylcsznxjhllhyllqqzqlxymrcwcxsljmczltzldwdjjllnzggjxppskygyggbfzpdkmwghcxmcgdxjmcjsdycabxjdlnbcddygskydqtxdjjyxmsaqazdcfslqxyjsjzylblxxwxqqzbjzlfbblylwdsljhxjyzjwtdjcyfqzqzzdzsxzzqlzcdzfchwspympqzmlpplffxjjnzzylsj*yqzfpfzksywjjjhrdjzzxtxxglghtdxcskyswmmtcw' +
  'ybazbjkshfhgcxmhfqhyxxyzftsjyzbxyxpzlchmzmbxhzzssyfymncwdabazlxktcshhxkxjjzjsthygxsxyyhhhjwxkzxssbzzwwhhcwtzzzpjxsnxqqjgzyzawllcwxzfxgyxyhxmkyydwsqmnjnaycyspmjkhwcqhylajjmzxhmmcnzhbhxclxtjpltxyjhdyylttxfszhyxxsjbjyayrsmxyplckdlyhlxrlnllstyzyyqygyhhsccsmzctzcxhyqfbyyrpbflfqtntszlljmhwtcjqyzwtllmlm*wmbzzs*zrbpdddlgjjbxccsrzqqygwcsxfwzlxccrstdzmcyggdyqsgtjmwljmymmsyhbbjdgyxccpshxnzcsbsjwjgjmppwaffyfnxhydxzylremzgzcyhsszdlljcsqfzxxkptxzgxjjgbmyyysnbtylbnlhpfzdcyfbmgqrrmsszxysgtznnyddzcdgbjafjbdknzblcsszbsgcycjs' +
  'zlmlrszbzzldl*llysxsqcqlyxzlsgkbrxbrbzcycxzjzeeyfgklzlyyhgzsgzlfjhgtgwkraajyzkzqtsshjjxdcyz*yjlzyrzdqqhgjzxsscbtgjbbfrtjxllfqwjgslqtymblpzdxtzagbdhzzrbgjhwnjtjxlksqfsmwlldqysjtxkzscfwjlbxftzlljzllqblcqmqqcgcdfpbbhzczjlpyygjdtgwdcfczqyyyqysrclqzfklzzzgffcqnwglhjycjjszlqzzyjbjzzbpdccmhjgxdqdgdlzq*fgpsytsdyfwwdjzhysxyycjcyhzwpbygxrylybhkjksfxtjjmmckhlltnyymsyxyzpdjjycdycwmdjjkqyrhllqxpsgtlwycljscbxjyzfnmlrgjjtyzbsyzmsjyjhgfzqmsyxrszcwtlrtqzsstkxgqggsptgcdnjsgcqcqhmxggztqydjkzdlbzsxjlhrqgggthqscpyhjhhgnygkggcmj' +
  'dzllcclxqsftgzslllmlcskccbljzzszmmnytpzsxqhjcjyqxyexzqzcpshgzzysxcdfgmwqrllqxrfztlystctmjcsjjthjnxtnrztzfqrhqgllgcxszzjdjlxcytsjtlnyxhszxcgjzyqpylfhdjsbpcczgjjjqzjqdybssllcmyttmqtbhjqnnygjynqyqmzgcjkpdcgmyzhqllsllclmholzgdylfzsljcqzlylzcjeshnyllqxgjxlyjyyyxnbcljsswcqqcjyllcldqyllzllbnylgqchxyyqoxccqkyjxxhyklksxaqqccqkkkkcsgyxxyqxygwtjohthxpxxxxslcyeychzzcbwqbbwjqzscszsslzylgdesjzwmymcytsdsxxscjpqqsqylyfzychdjdzywcbtjsycjkcyddjlbdjjsodzyqysqkyxdhhgqjyohdyxwgmmmajdybbbppbcmhcbljzsmtxerxjmhqdstpjdcbssmsssthjts' +
  'lmmtrcplzszmlqdsdmjmqpnqdxcfynnfsdqqyxhyaykqyddlqyyysszbydslntfgtzqbzmchdhczcwfdxtmqqsphqwwxsrgjcwtjtzzqmgwjjrjhttjbbgwzfxjhnqfxxqywyyhyscdydhhqmnmtmmchbszppzzgpmzfollcfwhmmsjzttdhlmyffytzzgzyskjjxqyjzqbhmbzclyghgfmshpcfzsnclpbqsnjyzslxjfpmtyjygbxlldlxpzjypjyhhzcywhjylsjexfsszywxkzjlladyslymqjpwxxhxsktqjezrpxxzghmhwqpwqlyjjqjjzszcfhjlchhnxjlqwzjhbmzyxbdhhypylhlhlgfwlcfyytlhjjcjmscpxstkpnhjxsntyxxtestjctlsslstdlllwwyhdhrjzsfgxssyczykwhtdhwjslhtzdqdjzxxqggyltzphcsqfzlnjtclzpfstpdynylgmjllycqhynsbchylhqyqtmzyb' +
  'bywrfqykjsyslzdyjmpxyyssrhzjnyqtqdfzbwwdwwrxcwhgyhxmkmyyyhmsmzhngcepmlqqmtcwctmhpxjpjjhfxyyzsjzhtybmstsyjdtqqqytlhynbyqzlcxcnzwsmylkfjxlwgbypjytysylymzcktdwlgsmzsylmpwlzwxwqzssazsyxyrhssntsrapccpwcmgdhhqzdzxfjhgzttsbjhgyzlzysmyclllybtyxhbbzjkssdmalhhycfygmqypjycqxjllljgclzgqlycjcctotyxmtmshllwcgfxymzmklpszzcxhhjyslctyjcyhxsgyxckxlzwpyjpdhjwpjpwsqqxlxxdhmrslzcyzwttcxkystzshbsccstplwsscjchjlcgcjssphylhfhhxjsxallnylmzdhzxylsxlwzykcldyahzcmgdyspjtqjzlngjpsjshctsdszlblmssmnyymjqbjhrcwtyydchqljapzwbgqybkfcmjwlzll' +
  'yylszydwhxpsbcmljpscgbhxlqhyrljxyswxhxzlldfhlslymjlzyflyjycdrjlfsyzfsllcqyqfgjyhyszlylmstdjcyhbzllnwlxxygyyhhmgdhxxhhlzzjzxczzzcyqzfnjwpylcpkpyypmclqkdgxzggwqbdxzzkzfbxxlzxjtpjpttbytszzdwslchzhsltjxhqlhyxxxywzyswtmzkhlxzxzpyhgchkjfsyh*tjrlxfjxptztwhplyxfcrhxshhkjxxyhzjdxjwylhyhmjtbflkhtxcwhcfwjzfpqrxqxcyyyjygrpxgscsxngqchkzdxhflxxhjjbyzwtqxxncyjjymswyjqrmhxzwfqsylzjzgbhynshbgttcsebhxxwxyhhxyxxsqyxmlywrgyqlxbbcljsylfcytjzyhyzawlhorjmksczjxxxyxchcytryxqjddsjfslyltsffyxlmtyjmzjyyyxltzcsxqzlhzxlwyxzhdnlxxhxjcdy' +
  'hlbrlmbrllaxksllljlyxxlycrylcjcgqcmtlzllcyzzpzpcyawhjjfybdyyzsepckzdqyqpbpcjpdcyzbdbbcyydycnnpjmtmlrmfmmgwygbsjgyksmdqqqztxmkqwgxllpjgtbqcdjjjfpkjkcxbljmswmdtqjxldlppbxcwkcqqbfqjczagzgmykphyyfzykndkzmbpjyxpxthlfpnyygxjdbkxnhhjhzjxstrstldxskzysybmxjlxyslbzyslhxjpfxbqnbylljqkygzmcyzzymccsl*lhzgwfwyxzmwcxtynhjhbyymcysbmhysmhdyshqyzchmjjmzcaahcfjbbhplxtylsxsdjgjdhkxxtxxnbhnmlngsltxmrhnlxqjxmzllyswqgdlbjhdcgjyqyymhwfmjybbbyjmjwjmdpwhxqldyapdfxxbcgjspckrssyzjmslbzzjfljjjlgxzgyxyxlszqyxbexyxhgcxbpldyhwecdwwcjmbtxc' +
  'hxyqxllxflyxlljlssfwdbzcmyjclmsytczbchqekcqbwlcgydblqppqzqfjqdjhymmcxtxdrmjwrhxcjzclqxdyynhyyhrslsrsywwzjymtltllgtqcjzyabtckzcjyccqljzqxalmzyyyzlwdxzxqdlljshgpjfjljhjabcqzdjgthhsstcyjlbswzlxjxrwgldlzrlzqtgsllllzlymxqgdzhgbdbhzpbrlw*x*bpfdwo***hlypc*jcc*dwbzpbzz*cyqxldomzblzwpdwyygdstthcsqsccrsssyslfybbntyjsydfndpthtzzmbbmxlcmyffgtjjqwftmdpjwdnlbzcmmczgbdzlqlfyfhssmjylsdchdzjwjcctljcldtljjcpddpjdssdynndbjlggjzxsxnlycybjjqycbylzcfzppgkcxzdzfztjjfgsjxzbnzyjqttyjwhtyczhymdjxttmpxsplzcdwslshxybzgtfmmcjtacbbmgdkw' +
  'ycyzcdszzyhflyctygwhkjyylsjcxgywjcbllcsnddbtzbsclyzczzssqdllmqyyhfllqllxfdyhabxggnywyypllsdldllbjcyxjzmlhljdxyyqytdlllbbgbfdfbbbjzzmdpjhgclgmjjpgaehhbwcqxaxhhhzchxyphjaxhlphjpgpzjqcqzgjjzzgzdmqyybdzphyhybwhazyjhykfgdpfqsdlzmljxjpgalxzdaglmdgxmmzqytxdxxpfdmmssympfmdmmkxksyzyshdzkjsysmmzzzmsydnzzczxbplstmddnmxckjmztyymzmzzmsqhhdccjemxxkljstgwlsqlyjzllsjssdbpmhnlyjczyhmxxhhzcjmdhxtkgrmxfwmcgmwkdcksxqmmmfzzydkmsclcmpcgmwspxqpzdsslcjkyxtwlgjyahzjgzqwcsnxyhmmpmlkjxmhlmlgmxctkzmjjyszjsyszhsyjzjcdajzybsdqjzgwzkgxfk' +
  'dmsdjlfmehkzqkjpeypzyszcdwyjffmzjylttdzzefmzlbnpplplpbpszalltylkckqzkgenqlhagyxydpxlgsxqqwq*kxqclhyxxmlyccwlymqysky*hlcjnszkpyzkcqzqljbdhdjhlasqlbydwqlwdnbqcryddztjybkbwszdxdtnpjdtctqdfxqqmgnseclstbhpwslctxxlpwydzklzygzcqapllkccylbqmqczqcljslqzdjxldthpjqdljjxzqdjyzhkzljcyqdyjppypeakjyrmpcbymcxkllzllfqpylllmbsgjcysslrsysqtmxyxqqzbdzrysyztffbzzsmzqhzssccmlyxwtpzgxzjgzgsjsgkddhtqggzllbjdzlcbchyxyzhzfyxxyzymsdbzzyjgtsmtfxqyxjssdgslnmdlrytzlryylxqhtxsrtzcgzxbnqqzfhykmzjbzymkbpnlyzpblmcnqyzzdsjzhjctshhyzzjrdyzhnf' +
  'xglfxslkgjtctssyllgzrzbbjzzklpkbczyslxyxbjfpnjzzxcdwxzyjxzzdjjgggrsrjkmsmzjlsjywqs*yhqjsxpjztzlsnshrnypjtwchklbsrzlcxwjqxqkysjycztlqzybbybwkjqdwwyzcytjcjxckcwdkkzhsgkdzxwwyyjqyytcytdjlxwkcckklcclzcqqdzlqlcsfqchqhsfsmqzzllbjjzbsjhtsjdysjqjpdlzcdcwjkjzzlpycgmzwdjjbsjqzsyzyhhxcbbjydssddzncglqmbtsfcbfdzdlznfgfjgfsmptjqlmblgqcyyxbqkdjjqsrfkztjdhczklbsdzcfytplljgjhtxzcsszzxstcygkgckgyoqxjplzpbbgtgyjzgczjszlbjlsjfzgkqqjcgyczpzqtldxrjxbsxxpzxhszyclwdxjjhxmfczpfzhqhqmqgkylyhtycgfrzgnqxcgpdlbzcsczqlljblhbdcypzzppdymt' +
  'zsgyhckcpzjgslclnscdsldzxbmsdlddfjmkdjdhslzxlszqpqpgjllybdszgqlbzlslkyyhzttncjyqtzzfszqztlljtyyllqllqyzqlbdzlslyyzymdfszsnhlxznczqzbbwskrfbcyzmthblgjpycnzcstlxshtzcyzlzblfeqhlxflcjlyljqcbzlzjghsstbrmhxzhjzclxfnbgxgtqjcztmsfzkjmssnxljkbhszxntnlzdntlmsjxgzjgjczxyhyhwrwwqnztnfjscpzshzjfyrdjsfscjzhjfzqzchzlxfxsbzqlzsgyfttdcszxzjbqmszkjrhxjzcgbjkhcggtjkjqglxbxfgtrtylxjxgdtsjxhjzjjcwzlcqsbtxhqgxtxxhxftsdkfjhzyjfjxrzcdlljcqsqqzjwqxswqtwgwbzcgcllqzbclmqjtzgzxzxljfrmyzflxyszxxjkxrmjdzdmmyxbsqbhgzmwfwtgmxlzbyytgzyccd' +
  'xyzxswg*yjyznbgpzjcqsyxcxrtfyzgrhztxszzthcbfclsyxzlzqmzlmplmxzjssflbysmyqsxjzxrxsqzzzssljflczjrcrxhhzxqwdshxsjjhqcxjbdynsysxjbqlpxzzpymlxzkyxlxcjlcycrxzzlldlllsjyhzxhyjwkjrwyhcpsgnrzlfzwfzznsxgxflzsxzzzbfcsyjdbrjkrdhhgxjljjtgxjxxstjtjxlyxqfcsgswmsbctlqzzwlzzkxjmltmjwhsddbxgzhdlbmyjfrzfsgclyjbpmlysmsxlszjqqhjzfxgfqfqbpxzgyyqxgztcqwyltlgwwwwhwlfsfgzjmgmgbgtjfsyzzgzyzaflsspmlbflcwbjzcljjmzlpjjlymqdmylyfbgygqzmlyzdxqyxrqqqhsxyyqqygjtyxfsfsllgnqcyhycwfhcccfxbylypllzqxxxxxkqhhxshjzcfdsczjxcpzwhhhhhapylhalpqafyhxd' +
  'yllkmzqgggddesrenzltzgchyppcsqjjhclljtolnjpzljlhymheydydsqycddhgzpndzclzywllznteytgxlhslpjjbdgwxpcdntjcklkclwkllcasstknzdnqnttlyyzssysszzryljqkcgbhhcrxrzydgrgcwcgzhffbppjfzynakrgywyqpqxxfkjtszzxswzddfbbqtbgtffznpzfpzxzpjszbmqhqcyxyldkljnypkygggdcjxxeahpnzgztzcmxcxmmjxnkszqnmnlwbwwxjjrhclstmcsjdzcxxtpcnpdtnnpglllzcjlspblpgjcdtnjnlyyrszffjfqwdpgzdwmrzcclodaxnssnyzrestyjwjyjdbcfxnmwttbqlwstszgybljpxglboclgpcbjftmxzljylzxcltpnclckxtfzjswcrxsfyszdkntlbyjcyjllstgqcbxnwzxbxklylhzlqzlnzcqwgzlgzjncjgcmnzzgjdzxtzjxyc' +
  'yycxxjyyxjjxsssjstssttppghtcsxwzdcsyfptfbchfbblzjclzzdbxgcxlqpxkfzflsyltywbmnjhskbmddbcysccldxycddqlyjjhmqllcsgljjsyfpyycayldjantqjpwycmmgqyysxdhqmzhszxpftwwzqswqrfkjlxjqqyfbrxjhlfwjgzyqacmyfrhccybyqwlpexcczsdyrlttdmqlykmbbgmyyjprkznpbsxyxbhyzdjdnghpmfsgbwfzmfqmmbzmzzcjjlcnyxyqgmlrygqccyhzlwjgcjchgmcjjfyzzjhycfrrcmtzqzxhfqgdjxccjeaqcrjyhpljlszdjrbcqhqdzrhylyqjsymhzydwldfryhbbydtssccwbxglpzmlzztqsscpjmmxjcsjytycwhycjwynsxlpemwjnmkllswtxhyyy*cmmcwjdqdjzglljwjnkhpzggflccsczmcbltbhbqjxqdjpdjqtghglfqawbzyzjltstd' +
  'hqhctcbchflqmpwdshyytqwcnztjtlbypbpdyyyxsqkxwyyflxxncwcsybmaelykkjmzzzbrxyaqjfljpfhhhxtzzxsgqqmhspgdzqwbwpjhzjdyjcqwzkthxsqlzyymysdzgrxckkhjlwpysyscsyzlrmlqsyljxbcxtlhdqzpcycykpppnsxfyzjjrcemhszmsxlxglrwgcstlrsxbygbzgztcpldjlslylymdtmtzpalcxpxjcjwtcyyzlblxbzlqmyljpghdslssdmhmbdczsxwhamlczcpjmcnhjyjnsygchskqmzzqdllkablwjqsfmocdxjrrlyqzhjmybyqlrhetfjzfrfksryxfjdwdsxxswsqjyslyxwjhsnlxyyxhbhawhhjcxwmyljcsqlkydttxbzsxfdxgxsjkhsxxybssxdpynzwrptjzczenygcxqfjykjbdmljcmqqxloxslyxxlylljdzbtymhbfsttqqwlhogyblscalzxqlh' +
  'twrrqhlstmypyxjjxmqsjpnbryxyjllyqylthylqyfmlgljdmllhfzwkzhljmlhljklj*tlqxylmbhhlnlsxqchxcfxxlhyhjjgbyzzkbxscqdjqdsxjzsygzhhmgsxcsymxfebcqwwrbpyyjqtyqcyjhqqzyhmwffhgzfrjfcdbxndqyzpcykhjlfrzgpbxzdbbgzqstlgdtylcqmgchhmfywlzyxkjlypjhsywmqqgqzmlzjnsqxjqsyjtcbehsxfssfxzwfllbcyyjdytdthwzzfjmqqyjlmqsxlldttkhhybfpwdyysqqrnqwlgwdebdwcyygcdlkjxtmxmyjsxhybrwfymwfrxyymxysctzzdfykmldhqdlwyqnlcryjblpsxcxywlsbrrjwxhqybhtydnhhgmmywytzcsqmdssccdalwztcpqpyjllqzyjswxwzzmmglmxclmxczmxmzsqtzppjqblpgxjzhbljjhycjsnxwcxsccdlxsyjdcq' +
  'cxslqyclzxlzzxmxqrjmhrhzjphmfljlmlclqnldxzlllfypngjysxcqqdcmqjzzxhnpnxzmekmxxykyqlxsxtxjxyhwdcwdzhqyybgybcyscfgfsjnzdrzzjzxrzrqjjymcanhrjtldbpyzbstjhxxzypfdwfgzzrpymtngxzqbyxmbbfcckrpjjbjegrzgyclkhzdxkknsjkcljspjyyzlqqjybzssqlllkjbcbktylccddblsppfylgydtzjyqggkqttfcxbdkdxxhybbfytyhbclpdytgdhryrnjsbtcsnyjqhklllzslydxxwbcjqsbxbfjzjcjdzfbxxbrmlazgcsnclbjdstblfrz*swsbxbcllxxlzdjzsjpylyxyyfqf*fbhjjjgbygjpmmmpssczjmtlyzjxswxtyledqpjmygqzjgdjlqjwjqllsdgjgygmscljjxdtygjqjqjcjzcjgdzdshqgsjggcjhqxsnjjzzbxhsgzxcxyljxyx' +
  'yydfqqjhjfxdhctxjdrxysqtjxyefyyssyxjxncyzxfxcsyszxyyschshxzzzgzzzgfjdldylnpzgyjyztyqzpbxqbdztzczyxxyhhscxshcggqhjhgxwsctmzmlhyxgebdylzkkwytjzrclekestdbcykqqsayxcjxwwgsbhjszydhcsjkqcxswxfctynydpzcczjqtzwjqdzzzqzljchlsbhbydxpsxshhezdxfptjqyzzxhyaxncfzyyhxgnxmywxtzsjbkhhgymxmxqcxtsbcqsjyxhtyylybcqlmmszmjzjllcogxzaajzyhjmchhcxzsxzdznleyjjzjbhzwzzsqtjpsxztdsxjjjznyazphhyysrrqdthzhayjyjhdzjzlswclybzyecwcycrylcxnhzydzydyjdfrjjhtrsqtxyxjrjhojynxelxsfsfjzghpzsxzszdzcqzbyyklsgsjhczshdgqgxyzgxchxzjwyqwgyhksseqzzndzfkw' +
  'ysstclzstsymcdhjxxyweyxczaydmpxmdsxybsqmjmzjmtzqlpjyqzcgqhxjhhhxxhlhdldjqcldwbsxfzzyyschtytyjbhecxhjkgjfxbhyzjfxhwhbdzfyzbcapnpgnydmsxhkmmmamlnbyjtmpxyjmcthjbzyfcgdyhwphftgzzezsbzegpbmdskftycmhbllhgpzjxzjgzjyjzsbbqsczzlzccstpgxmjsfdcczjzdjxcybzlfcjsazfgszlybcwzzbyzdzypswyjgxzbdsysxlgzbzfygczxbzhzftpbgzgejbstgkdmfhyzzjhzllzzgjqzlsfdjsscbzgpdlfzfzszyzyzsygcxsntxchczxtzzljfzgqsqyxzjqccccdjcdxzjyqjqcgxztdlgscxzsyjjqtcclqdqztqchqqjzyezzzpbkkdgfcjfztypqyqttyjlmbdktjcpqzjdzfpjsbnjlgyjdxjdzqkzgqkxdlbzjtcjdqbxdjjjst' +
  'cjnxbxcmslyjcqmtjjwwcjjnjnlllhjcwqtbzqyczczpzzdzyddcyzdzccjgtjfcdprntctjdcqtqndtjnplzbcllctdsxkjzqdpzlbznbtjdcxfczdbccjjltqqpldcgztbbzjcqdcjwynllzlzccdwllxwzlxrxntqjczxkjlsgdfqtddglrlajjtklymkqlldzytdyyjygjwyxdxfrskstcdenqmrkqzhhqkdldazfkypbggpzrebzzykyqspegjjglkqzzzslysywyzwfqznlzhlzhwcgkypqgnpgblplrrjyxcccgyhsfzfwfzywtgzxyljczwhxzjzblfflgskhyjdeyjhlpllllcygxdrzelrhgklzzyhzlyqszzjzqljzflnbhgwlczcfjwspyxnlzlxgccpzbllcxbbbbxbbcbbcrnnzccyrbdsyldcgqyyqxygmqzwtzydyjhyfwdehzdjywlccctzyjjcdedpzdztsy*jhdymbjnyjzlx' +
  'tsstphndjxxbyxqtzqddtjtdyztgwscszqflshlglbczbhdlyzjyckwtydylbnydsdsycctyszyyebgexhqddwnygyclxtdcystqmygzasccszzddlcclzrqxyyeljsbymxshztembbllyyllytdqyshymrqxkfkbfxnxsbychxbwjyhtqbpbsbwdzylkgzskyghxzjhhxjxgnljkzlyycdclfwfghljgjybxblybxqpqgztzplncybxdjyqydymrbesjyyhkxxstmxrczzywxyhybmcflyzhqyzmqxdbxbzwzmslpdmyckfmzklzcyqyczlhxfzlydqzpzygyjyzmdxdzfyfyttqtchgsfczmlccytzxjcytjmkslpzhysnwllytpzctzzcktxdhxxtqcypksmqccyyazhtjpcylzlyjbjxtpnyljyynrxcylmmnxjsmybcsysslzylljjgyldzdpqhfzzblfndsqkczfyhhgqmrdsxycstxnqqrpyj' +
  'bfcxdyqfbnxejdgyqbsrcnfyyqpghyjdyzxgrhtkyleqdzntsmgklbsgbpyszbydjzsstjzstxzbhbscsbzczptqfzmqflypybbjgszmxxdjmtsyskkbjtxhjcegbsmhyjzcxtmljyxrzzqscxxqptzhmkdxxxjcljprmyygadyskqlsadhrskqxzxztcxhztlmlwxybwsyctbhjhjfcwzsjwwtkzlxqshlyczjxemplprcgltbzztlzjcyjgdtslklpllqpjmzpapxyzlaktkdnczzbncctdqqzjyjgmctxldgcszlmlhbglkfbnwzhdxphlfmkyclgxdtwzfrjejctzhydxykshwfzcqshknmqqhtchymjdjskhxzjzbzzxympajqmcdbxlsklyynwrtsqgscbpdbsgzwyhtlkssswgzzlyytnxjgmjszsxfwnlsoztxgxlsammlbwldqcylakqcqstmycfjbslxclzjclxxksbzqzlhjphqplsxsc' +
  'gslnhpsfqqxtxjjzlqldxzjjzdyydjnzptfcdskjfsljhylzqjzlbthydgdjfdbyazxdzhzjnhhqbygnxjjqczmlljzkspldsclbblxklelxjlbjycxjxgcnlcqplzlznjtzljgyzdzpltqcssfdmnycxgbtjdcznbgbqyqjwgkfhtnbyqzqgbkpbbyzmtjdytblsqmbsxtbnpdxklemyycjynzdtldykzzxtdxhqshygmzsjycctayrzlpwltlkxslzcggexclfxlkjrtlqjaqzncmbqdkkcxglczjzxjhptdjjmzqykqsecqzdshhadmlzfmmzbgntjnnlhbyjbrbtmlbyjdzxltjlpldlpcqdhlhzlycblcxccjadjlmcmmsshmybhbskkbhrsxxjmxsdznzpxlbbrhgghfchgmsklltsjyycqlcskywyehywhbhqywbawykqldq*tntkhqcgdqktgpkxhcpdhtwtmssyhbwcrwxhjmkmzngwtmlk' +
  'fghkjyldyycxwhyeclqhkqhttqkhffldxqwytyydesbpkyrzpjfyyzjceqdzzylattbbfjllcxdlmjsdxegygsjqxcwbxsszpdyzcxdnyxpfzqdlyjccpltxlsxyzyrxcyyydylwwndsahjsygyhgywwaxtjzdaxysrltdpssyxfnejdxyzhlxlllzhzsjnyqyqjxyjghzgjcyjchzlycdshhsgczyjgcllnyzcjyyxnfsmwfpylcyllabwddhwdxjmcxztzpmlqzhsfhzynstlldywlslxhymmylmbwwkyxyadtxylldjpybpwfxjmmmllhafdllaflbhhhbqqltzjcqjjdjtffkmmmpymhygdcqrddwrqjxnbysnmzdbxytbjhpybygtjxaahgqdqtmbstqjkbtspkjlxrbeqqhqmjjbdjwtgtbxpgbktlgqxjjjcdhxqdwjlwrfmqgwqhckryswgbtgygbwsdwdwrfhwytjjxxxjyzyslphyypayx' +
  'hydqqxshxyxeskqhywbdddpplcjlhqeewjksyykdyplfjthkjltcyjhhjttbltzzcdlthqkcjqysteeywkyzyxxyysddjkllpwmcyhqgxyhcrmbxpllnqydqhxsxxwgdqbshyllpjjjthyjkyphthyyktyezyenmdshlcrpqfbgfxzbsbtlgxxjbswyysksflxlpplbbblbsfxfyzbsjssylpbbffffsscjdstzsxtryycyffsyzyzbjtbctsbsdhrtjhbytcxyjeylxcbnebjdsysyhgsjcbxbydfzwgenyhhthjhaxfwgcstbgxklstywmtmbyxjskzsxdyjrcytwxzfhmymcxlznsdjtttxrycfyjsbsdyerxhgjxbbdeynjghxgckgscymblxjmsznskgxfbnbbthfjaafxyxfpxmyfhdttcxzzpxrsywzdlybbktyqwqjpzypzjznjpzjlztfysbttslmptzrtdxqsjehbzylzdhljsqmlhtxtj' +
  'ecxslzzspktlzkqqyfsygywpcpqfhqhytqxzkrsgtgsqczlptxcdyyzssqzslxlzmacpcqbzyxhbsxlzdltcdjtylzjyytpzylltxjsjxhlbmytxcqrblzssfjzztnjydxmyjhlhpblcyxqjqqkzzscpzkswalqsplcczjsxgwwwygyatjbbctdkhxhkgtgpbkqyslbxbbckbmllxdzstbklggqkqlsbkkdfxrmdkbftpzfrtbbmfeeqgxkjpzsstlbztpszqzsjthljqlzbpmsmmsxlqqnhknblrddnhxdkddjcyygyfxgzlgsygmjqgkhbpmxyxlytqwlwgcpbmjxcyzydrjbhtdjyejshtmjsbyplwhlzffnypmhxqhpltbqpfbjwjdbygpnxtbfzjgsdctjshxeawzzylltyybwjkgxghlfkxtjtmszsqynzggswqsphtlsskmclzxyszqqxncjdqgzdlfnykljcjllzlmzznhydsshthxzlzjbb' +
  'hqzwwycrdhlyqqjbeyfsjxthsrxwjhwpslmssgzttyeyqqwrslalhmjtqjsmxqbjjzjxzyzkxbyqxbjxshzssfglxyxzxfghkzszggylclsarjxhslllmzxelglxydjytlfbhbpnlyzfbbhptgjkwetzhkjjxzxxglljlstgshjjyqlqzfkcgnndjsszfdbctwwseqfhqjbsaqtgypjlbxbmmywxjslzhglzgnyfljbyfdjfrgsfmbyzhqfbwjsyfyjjphzbyyzffwodjrlmftmlbzgycqxcdjygzyyyydytydwegazyhxjlzyyhlrmgrjxzclhneljjthtbwjybjjbxjjtjteekhwslzplpsfazpqqbdlqjjtyyqlyzkdksqjyyjzldqcgjqyzjsycmraqthtejmfctyhypkmhycwjdcfhyyxwshctxrljgjshccyyyjltkttytmxgtcjtzayyoczlylbszywjytsjyhbyshfjlygjxxtmzyyltxxyp' +
  'zlxyjzyzyypnhmymdyylblhlsyygqllnjjymsoycbzgdlyxylcqyxtszegxhzglhwbljheyxtwqmakbpqcgyshhehqcmwyywljyjhyyzlljjylhzyhmgsljljxcjjyclycjbcpzjzjmmylcjlnqljjjlxxjmlszljqlycmmhcfmmfpqqmfxlqmcffqmmmmhmz*fhhjgtthhkhslnchhyqdxtmmqdcydyxyqmyqylddcyyydazdcymdydlzfffmmycqcwzzmabtbyctdmndzggdftypcgcyttssffwbdtzqssystwjjhjytsxxylbyqhwwhxezxwznnqzjzjjqjccchyyxbzxzcyjtllcqxynjycyycynzzqyyyewyczdcjycchyjlbtzyycqwlpgpyllgkdldlgkgqbgychjx*';
export const PINYIN_ALT = {
  0x4e01: 'z', 0x4e02: 'qy', 0x4e07: 'm', 0x4e0c: 'j', 0x4e0d: 'f', 0x4e14: 'j', 0x4e31: 'k', 0x4e3c: 'd', 0x4e41: 'j', 0x4e47: 'z',
  0x4e48: 'y', 0x4e50: 'y', 0x4e57: 's', 0x4e58: 's', 0x4e5a: 'y', 0x4e5c: 'm', 0x4e7e: 'g', 0x4e7f: 'l', 0x4e87: 'm', 0x4e9b: 's',
  0x4e9d: 'z', 0x4e9f: 'q', 0x4ea2: 'hg', 0x4ea8: 'p', 0x4eb9: 'm', 0x4ec7: 'q', 0x4ed0: 's', 0x4edb: 'cd', 0x4ee0: 'h', 0x4ee1: 'g',
  0x4ee7: 'z', 0x4eef: 'm', 0x4ef0: 'a', 0x4ef8: 'f', 0x4efd: 'b', 0x4f0e: 'q', 0x4f12: 'y', 0x4f1a: 'k', 0x4f20: 'z', 0x4f21: 'j',
  0x4f3a: 'c', 0x4f3d: 'qg', 0x4f41: 'c', 0x4f43: 't', 0x4f44: 'g', 0x4f4b: 's', 0x4f5a: 'd', 0x4f5b: 'b', 0x4f6b: 'h', 0x4f74: 'n',
  0x4f97: 't', 0x4f9f: 'c', 0x4fa5: 'y', 0x4fa7: 'z', 0x4fb1: 't', 0x4fb8: 'd', 0x4fbf: 'p', 0x4fc7: 'k', 0x4fcf: 'x', 0x4fde: 's',
  0x4fdf: 'q', 0x4fe1: 's', 0x4fe5: 'j', 0x4ff6: 't', 0x4fff: 'c', 0x5005: 'z', 0x5018: 'c', 0x501e: 'j', 0x5045: 't', 0x5052: 'd',
  0x5062: 'q', 0x5072: 's', 0x5074: 'z', 0x5080: 'g', 0x5082: 'st', 0x508b: 'j', 0x5094: 'j', 0x5095: 'j', 0x50ae: 'c', 0x50b3: 'z',
  0x50b6: 'c', 0x50c4: 'b', 0x50dd: 'z', 0x50e3: 'j', 0x50e5: 'y', 0x50ea: 'j', 0x50eb: 'w', 0x50ee: 'z', 0x5103: 'ts', 0x5117: 'ya',
  0x5134: 'x', 0x5136: 'x', 0x514a: 'ry', 0x514c: 'ry', 0x514f: 'z', 0x5151: 'ry', 0x516a: 's', 0x5176: 'j', 0x5179: 'c', 0x51af: 'p',
  0x51c0: 'c', 0x51c8: 'c', 0x51f5: 'q', 0x51f9: 'w', 0x5228: 'b', 0x5238: 'x', 0x5239: 's', 0x524e: 's', 0x5261: 's', 0x5262: 'z',
  0x526c: 'z', 0x5273: 'z', 0x5278: 'z', 0x5279: 'j', 0x527f: 'c', 0x528b: 'c', 0x52a6: 'l', 0x52a9: 'c', 0x52dc: 'y', 0x52e6: 'c',
  0x52ed: 'd', 0x52f7: 'x', 0x530b: 'y', 0x5319: 's', 0x5328: 'c', 0x532e: 'g', 0x5331: 'g', 0x533a: 'o', 0x533c: 'q', 0x5340: 'o',
  0x5352: 'c', 0x5355: 'sc', 0x535b: 'l', 0x535c: 'p', 0x535d: 'g', 0x5361: 'q', 0x536c: 'y', 0x5382: 'ah', 0x5383: 'y', 0x5388: 'a',
  0x5394: 's', 0x53a6: 'x', 0x53b1: 'q', 0x53b6: 'm', 0x53b7: 'h', 0x53b8: 'm', 0x53b9: 'r', 0x53c2: 's', 0x53c3: 's', 0x53c4: 's',
  0x53c5: 's', 0x53c6: 'y', 0x53d5: 'ylj', 0x53da: 'x', 0x53de: 'y', 0x53e5: 'g', 0x53e8: 't', 0x53ec: 's', 0x53f6: 'x', 0x5401: 'y',
  0x5405: 's', 0x5408: 'g', 0x540b: 'd', 0x5413: 'h', 0x5416: 'y', 0x5421: 'p', 0x5424: 'g', 0x5426: 'p', 0x542a: 'h', 0x542d: 'h',
  0x5432: 's', 0x5437: 'cj', 0x543a: 'r', 0x543d: 'o', 0x543e: 'y', 0x5447: 'q', 0x5452: 'm', 0x5454: 't', 0x545a: 'q', 0x5461: 'm',
  0x546b: 'c', 0x546e: 'z', 0x5470: 'c', 0x5472: 'z', 0x5474: 'xg', 0x5475: 'a', 0x5477: 'g', 0x547a: 'x', 0x5480: 'j', 0x5481: 'g',
  0x5496: 'g', 0x54a5: 'd', 0x54ad: 'xq', 0x54af: 'lk', 0x54b0: 'x', 0x54b3: 'k', 0x54b6: 's', 0x54b9: 'a', 0x54bc: 'hg', 0x54cf: 'h',
  0x54d5: 'h', 0x54dc: 'z', 0x54e6: 'e', 0x54f1: 'p', 0x54fe: 'y', 0x54ff: 'j', 0x550a: 'q', 0x550c: 'dx', 0x5514: 'n', 0x551d: 'h',
  0x552b: 'j', 0x552c: 'x', 0x5532: 'w', 0x5541: 't', 0x554d: 'zxd', 0x5550: 'q', 0x5551: 'sjt', 0x5558: 'w', 0x5559: 'c', 0x555a: 't',
  0x555e: 'e', 0x5568: 'q', 0x556b: 's', 0x5574: 'c', 0x558b: 'z', 0x558f: 'r', 0x5590: 'hg', 0x5594: 'o', 0x559b: 'yx', 0x559d: 'y',
  0x55a0: 'c', 0x55a5: 'z', 0x55ac: 'j', 0x55ae: 'sc', 0x55af: 'b', 0x55b0: 'sq', 0x55b3: 'c', 0x55bf: 'q', 0x55c3: 'x', 0x55c4: 's',
  0x55ca: 'h', 0x55cc: 'y', 0x55d2: 't', 0x55d7: 'g', 0x55d9: 'b', 0x55db: 'q', 0x55fa: 's', 0x5604: 'd', 0x5605: 'g', 0x5607: 'c',
  0x560f: 'j', 0x5610: 'x', 0x5618: 's', 0x562c: 'c', 0x5632: 'z', 0x5638: 'm', 0x563c: 'xs', 0x563d: 'c', 0x563e: 't', 0x563f: 'm',
  0x5643: 'b', 0x5648: 'zh', 0x564b: 'k', 0x5653: 's', 0x5666: 'h', 0x566d: 'qc', 0x5671: 'x', 0x5674: 'f', 0x5677: 'h', 0x5684: 'o',
  0x5687: 'x', 0x568a: 'p', 0x568b: 'c', 0x568c: 'z', 0x5697: 'p', 0x56a1: 'h', 0x56a3: 'x', 0x56c3: 'c', 0x56cb: 'c', 0x56d0: 'ny',
  0x56d7: 'g', 0x56dd: 'n', 0x56e4: 'd', 0x56f2: 't', 0x5708: 'j', 0x570f: 'j', 0x571c: 'y', 0x5729: 'w', 0x5731: 's', 0x573b: 'y',
  0x5746: 'f', 0x5748: 'k', 0x5749: 'd', 0x574b: 'b', 0x574f: 'p', 0x5754: 'l', 0x5762: 'b', 0x576c: 'g', 0x577b: 'c', 0x578c: 't',
  0x57b8: 'h', 0x57ba: 'f', 0x57c4: 'f', 0x57c5: 'f', 0x57c6: 'j', 0x57c9: 'j', 0x57cf: 'y', 0x57d0: 'j', 0x57d4: 'b', 0x57e5: 'z',
  0x57e9: 'c', 0x57f1: 't', 0x57f3: 'x', 0x57f6: 's', 0x5807: 'q', 0x580b: 'b', 0x5811: 'zj', 0x5815: 'h', 0x5821: 'p', 0x5825: 'w',
  0x5828: 'ey', 0x586b: 'z', 0x5878: 'q', 0x5879: 'j', 0x587c: 't', 0x5886: 'z', 0x58a4: 't', 0x58a5: 'd', 0x58ab: 'd', 0x58ae: 'h',
  0x58bd: 'a', 0x58bf: 't', 0x58c6: 'bj', 0x58cf: 'x', 0x58f3: 'q', 0x5903: 'y', 0x5905: 'x', 0x5906: 'f', 0x5917: 'y', 0x5918: 'w',
  0x592f: 'b', 0x5932: 'b', 0x5935: 't', 0x5939: 'gx', 0x593e: 'gx', 0x5943: 't', 0x5947: 'j', 0x594d: 'j', 0x5951: 'x', 0x595e: 'z',
  0x5964: 'pt', 0x5965: 'y', 0x5967: 'y', 0x5972: 'c', 0x5973: 'r', 0x5975: 't', 0x5979: 'j', 0x5983: 'p', 0x598b: 'y', 0x598e: 'j',
  0x5994: 'h', 0x599a: 'p', 0x599c: 'j', 0x59a7: 'y', 0x59b7: 'y', 0x59e3: 'x', 0x59e4: 'd', 0x59e5: 'm', 0x59f0: 'x', 0x59f1: 'h',
  0x59f6: 'y', 0x59fa: 's', 0x5a0d: 's', 0x5a12: 'm', 0x5a15: 'l', 0x5a1d: 'b', 0x5a1e: 's', 0x5a2a: 'y', 0x5a2d: 'a', 0x5a37: 's',
  0x5a3e: 'e', 0x5a44: 'b', 0x5a58: 'j', 0x5a5c: 'j', 0x5a64: 'c', 0x5a65: 'n', 0x5a69: 'a', 0x5a6b: 'k', 0x5a78: 'y', 0x5a7c: 'c',
  0x5a7e: 'y', 0x5a82: 't', 0x5a86: 'n', 0x5a90: 'p', 0x5a9e: 's', 0x5aa0: 't', 0x5aae: 'y', 0x5ab0: 'z', 0x5ac0: 's', 0x5ac5: 's',
  0x5ae8: 'n', 0x5b10: 'yj', 0x5b1b: 'hx', 0x5b45: 'x', 0x5b48: 'h', 0x5b49: 'q', 0x5b4e: 'c', 0x5b56: 'z', 0x5b59: 'x', 0x5b67: 'n',
  0x5b6b: 'x', 0x5b8a: 'j', 0x5b93: 'f', 0x5b95: 't', 0x5b9b: 'y', 0x5bb2: 's', 0x5bbf: 'x', 0x5bc1: 'z', 0x5bd6: 'q', 0x5be0: 'j',
  0x5c04: 'y', 0x5c06: 'q', 0x5c09: 'y', 0x5c0c: 'z', 0x5c22: 'y', 0x5c28: 'lp', 0x5c3e: 'y', 0x5c3f: 's', 0x5c4f: 'b', 0x5c5e: 'z',
  0x5c5f: 't', 0x5c6c: 'z', 0x5c6f: 'z', 0x5c70: 'j', 0x5c78: 'l', 0x5c7d: 'a', 0x5c82: 'k', 0x5ca8: 'j', 0x5cc7: 'k', 0x5cca: 'n',
  0x5cd2: 't', 0x5cd9: 's', 0x5ce4: 'j', 0x5ceb: 'y', 0x5d12: 'c', 0x5d25: 'b', 0x5d2d: 'c', 0x5d35: 'd', 0x5d3b: 's', 0x5d3c: 'd',
  0x5d41: 'z', 0x5d45: 'd', 0x5d4c: 'k', 0x5d4d: 'm', 0x5d51: 'j', 0x5d63: 't', 0x5d64: 'y', 0x5d66: 'k', 0x5d6a: 'q', 0x5d83: 'c',
  0x5d84: 'c', 0x5da0: 'q', 0x5da1: 'g', 0x5da6: 's', 0x5db0: 'j', 0x5db1: 'j', 0x5db2: 'xj', 0x5dc2: 'gj', 0x5dc6: 'h', 0x5de0: 'x',
  0x5df7: 'h', 0x5e11: 'n', 0x5e13: 'w', 0x5e31: 'd', 0x5e34: 's', 0x5e39: 'q', 0x5e3a: 'j', 0x5e53: 'q', 0x5e62: 'c', 0x5e6c: 'd',
  0x5e7f: 'a', 0x5e89: 't', 0x5e8d: 't', 0x5eac: 'p', 0x5eb0: 'p', 0x5eb4: 'c', 0x5ec6: 'wh', 0x5ec8: 'x', 0x5ed1: 'q', 0x5ee7: 's',
  0x5f04: 'l', 0x5f1f: 't', 0x5f21: 'z', 0x5f2e: 'j', 0x5f32: 'y', 0x5f37: 'j', 0x5f39: 'd', 0x5f3a: 'j', 0x5f3e: 't', 0x5f48: 't',
  0x5f4a: 'j', 0x5f50: 'x', 0x5f61: 'x', 0x5f6d: 'b', 0x5f74: 'b', 0x5f75: 'y', 0x5f77: 'f', 0x5f8d: 'j', 0x5f8e: 'z', 0x5f9e: 'z',
  0x5fa5: 't', 0x5fa6: 'x', 0x5fb2: 'c', 0x5fb8: 'z', 0x5fba: 'y', 0x5fc2: 'j', 0x5fca: 't', 0x5fd3: 'h', 0x5fd4: 'q', 0x5fd5: 's',
  0x5fda: 'l', 0x5fde: 'w', 0x5fdf: 'w', 0x5fea: 'z', 0x5fec: 's', 0x5fef: 's', 0x5ff3: 'zd', 0x5ff9: 'w', 0x5ffc: 'h', 0x5ffe: 'x',
  0x6010: 'j', 0x6017: 'z', 0x6018: 'g', 0x601a: 'jz', 0x601e: 'c', 0x6022: 'd', 0x6036: 'p', 0x6038: 's', 0x604c: 'y', 0x6053: 'q',
  0x6054: 'j', 0x6057: 'k', 0x606b: 't', 0x606e: 'z', 0x6076: 'w', 0x6081: 'j', 0x6086: 's', 0x6088: 'k', 0x608e: 'j', 0x609d: 'l',
  0x60a5: 'n', 0x60cc: 'w', 0x60d0: 'x', 0x60d3: 'j', 0x60d4: 't', 0x60db: 'm', 0x60dd: 't', 0x60e1: 'w', 0x60e2: 'r', 0x60ff: 's',
  0x6109: 't', 0x6112: 'q', 0x6113: 'tsy', 0x6116: 'xd', 0x6118: 'q', 0x6121: 's', 0x6129: 'h', 0x613e: 'x', 0x6145: 's', 0x6149: 'c',
  0x6150: 'h', 0x616c: 'q', 0x6178: 'c', 0x6195: 'dz', 0x619e: 't', 0x61a2: 'j', 0x61c1: 'h', 0x61c6: 's', 0x61dd: 'yn', 0x61e0: 'j',
  0x61e2: 'x', 0x6205: 'z', 0x6206: 'z', 0x6207: 'g', 0x620c: 'q', 0x620f: 'h', 0x621b: 'g', 0x622f: 'h', 0x6231: 'x', 0x6232: 'h',
  0x6241: 'p', 0x6244: 'j', 0x6250: 'c', 0x6252: 'p', 0x625a: 'yl', 0x625b: 'g', 0x625c: 'w', 0x625d: 'wk', 0x6261: 'cy', 0x6262: 'jx',
  0x6271: 'cq', 0x6273: 'p', 0x6277: 'a', 0x6278: 'z', 0x627b: 'sk', 0x6282: 'wz', 0x6287: 'g', 0x628c: 's', 0x6290: 'r', 0x6298: 's',
  0x6299: 'f', 0x629d: 'n', 0x62a2: 'c', 0x62aa: 'p', 0x62ad: 't', 0x62b2: 'q', 0x62c1: 'y', 0x62c2: 'b', 0x62cc: 'p', 0x62d3: 'z',
  0x62d7: 'n', 0x62d8: 'g', 0x62da: 'f', 0x62ec: 'g', 0x62f5: 'z', 0x62f8: 'ch', 0x62fa: 's', 0x62fd: 'y', 0x6304: 'g', 0x6310: 'r',
  0x6315: 's', 0x631d: 'z', 0x631f: 'j', 0x6329: 's', 0x6333: 'q', 0x6337: 'p', 0x633e: 'j', 0x6341: 'k', 0x6347: 'c', 0x6348: 'sc',
  0x634a: 'f', 0x6354: 'z', 0x6357: 'pz', 0x635d: 's', 0x6365: 'y', 0x636c: 'b', 0x6370: 'w', 0x6372: 'q', 0x6375: 't', 0x637c: 'w',
  0x637e: 'x', 0x6394: 'w', 0x639c: 'y', 0x639d: 'x', 0x639e: 's', 0x639f: 'd', 0x63ab: 'c', 0x63b8: 's', 0x63ba: 'xs', 0x63c1: 'k',
  0x63c2: 'y', 0x63ca: 'c', 0x63cc: 'zc', 0x63d0: 'd', 0x63d4: 's', 0x63d8: 'y', 0x63df: 'j', 0x63e2: 'q', 0x63e3: 'tz', 0x63e5: 't',
  0x63ed: 'q', 0x63f0: 'd', 0x63f2: 'sy', 0x63f5: 'q', 0x640a: 'z', 0x6411: 'n', 0x6412: 'b', 0x6415: 'e', 0x641a: 'x', 0x6429: 'z',
  0x642b: 'b', 0x6431: 'n', 0x6436: 'c', 0x6437: 's', 0x6444: 'n', 0x644c: 's', 0x644e: 'ln', 0x6453: 'p', 0x6455: 'tz', 0x6456: 'jc',
  0x6461: 'x', 0x6462: 'c', 0x6468: 'z', 0x646a: 'q', 0x646e: 'q', 0x6470: 'c', 0x6475: 'm', 0x6477: 'c', 0x647c: 'q', 0x648d: 'q',
  0x6497: 'g', 0x649c: 'z', 0x649d: 'w', 0x64a3: 's', 0x64a8: 's', 0x64ae: 'z', 0x64b1: 't', 0x64bd: 'yj', 0x64be: 'w', 0x64cf: 'j',
  0x64d7: 'b', 0x64f3: 'j', 0x64fd: 'y', 0x64ff: 'z', 0x6503: 's', 0x6508: 'p', 0x6512: 'c', 0x6515: 'j', 0x651d: 'n', 0x6522: 'c',
  0x6526: 's', 0x6532: 'qy', 0x653c: 'h', 0x6544: 'm', 0x654a: 's', 0x654b: 'e', 0x6560: 'q', 0x6567: 'yj', 0x656a: 'q', 0x6571: 'z',
  0x6573: 'z', 0x6581: 'd', 0x6584: 't', 0x6594: 'z', 0x6596: 'm', 0x65a1: 'g', 0x65a6: 'z', 0x65ba: 'j', 0x65bc: 'y', 0x65bf: 'l',
  0x65c1: 'b', 0x65c7: 'b', 0x65e0: 'm', 0x65f0: 'h', 0x65f2: 'y', 0x65fd: 'z', 0x6633: 'd', 0x6647: 'k', 0x665f: 'c', 0x666f: 'y',
  0x6675: 'd', 0x667b: 'y', 0x668f: 's', 0x6695: 'l', 0x66b4: 'p', 0x66dd: 'b', 0x66fd: 'c', 0x66fe: 'z', 0x6701: 'qj', 0x6703: 'k',
  0x6705: 'h', 0x6707: 'p', 0x670c: 'f', 0x670f: 'k', 0x6710: 'xc', 0x6718: 'z', 0x671a: 'mw', 0x671d: 'z', 0x671f: 'j', 0x6723: 'c',
  0x672e: 's', 0x672f: 'z', 0x6731: 's', 0x6737: 'tm', 0x6739: 'q', 0x6745: 'w', 0x6752: 'e', 0x6753: 'b', 0x6754: 'z', 0x675d: 'zld',
  0x676b: 'zx', 0x676c: 'w', 0x676e: 'f', 0x6778: 'd', 0x677b: 'c', 0x6782: 'y', 0x6788: 'm', 0x678b: 'b', 0x6791: 'd', 0x679d: 'q',
  0x679e: 'z', 0x67ae: 'z', 0x67b1: 's', 0x67b8: 'j', 0x67b9: 'f', 0x67bb: 'x', 0x67c1: 'd', 0x67c2: 'dl', 0x67c5: 'c', 0x67c8: 'b',
  0x67dc: 'j', 0x67e2: 'c', 0x67e3: 'z', 0x67e5: 'z', 0x67e8: 'p', 0x67ed: 'fp', 0x67ee: 'zw', 0x67f7: 'c', 0x67f8: 'p', 0x67f9: 'f',
  0x67fb: 'z', 0x6805: 'zc', 0x680e: 'y', 0x6816: 'x', 0x681d: 'k', 0x6821: 'j', 0x6827: 'x', 0x682b: 'z', 0x683a: 'y', 0x684b: 't',
  0x6859: 'm', 0x6861: 'n', 0x6867: 'h', 0x686d: 'z', 0x686f: 'y', 0x6872: 'p', 0x6873: 'f', 0x6880: 'y', 0x688b: 'j', 0x688c: 'c',
  0x688e: 'y', 0x6895: 'e', 0x68a3: 'c', 0x68a9: 'sq', 0x68b4: 'y', 0x68bc: 'cd', 0x68c7: 's', 0x68cd: 'h', 0x68cf: 'z', 0x68d1: 'b',
  0x68d3: 'p', 0x68e3: 't', 0x68ec: 'j', 0x68ef: 's', 0x68f4: 's', 0x68f7: 's', 0x68fd: 's', 0x6904: 'q', 0x6906: 'zd', 0x6909: 'c',
  0x690a: 'c', 0x690c: 'k', 0x690e: 'c', 0x6911: 'p', 0x6926: 'j', 0x692f: 'c', 0x6932: 'h', 0x6937: 'j', 0x6939: 'z', 0x6942: 'c',
  0x6947: 'k', 0x6956: 'z', 0x695b: 'h', 0x6964: 'c', 0x6965: 'x', 0x696a: 'y', 0x696f: 's', 0x6971: 'z', 0x6974: 's', 0x6977: 'j',
  0x697d: 'y', 0x6985: 'y', 0x698c: 'p', 0x6990: 'n', 0x6991: 'b', 0x699d: 'x', 0x69cf: 'lx', 0x69d9: 'z', 0x69db: 'j', 0x69e2: 'd',
  0x69e3: 'g', 0x69e6: 'y', 0x69eb: 'sq', 0x69ed: 's', 0x69ef: 'z', 0x69f1: 'c', 0x69fe: 'w', 0x6a02: 'y', 0x6a05: 'z', 0x6a06: 'c',
  0x6a14: 'j', 0x6a18: 't', 0x6a1b: 'l', 0x6a22: 'm', 0x6a27: 'x', 0x6a48: 'n', 0x6a4f: 'j', 0x6a54: 'd', 0x6a56: 'c', 0x6a5a: 'q',
  0x6a5d: 'd', 0x6a66: 'c', 0x6a67: 'c', 0x6a6a: 'y', 0x6a7e: 'q', 0x6a98: 'b', 0x6a9c: 'h', 0x6aa1: 'st', 0x6ab6: 'l', 0x6ab7: 'm',
  0x6abb: 'k', 0x6abd: 'r', 0x6ace: 'g', 0x6ad6: 'c', 0x6adf: 'y', 0x6af0: 'g', 0x6b03: 'z', 0x6b08: 'z', 0x6b26: 'x', 0x6b2a: 'qx',
  0x6b2c: 'a', 0x6b2f: 'k', 0x6b38: 'e', 0x6b39: 'y', 0x6b3b: 'x', 0x6b3f: 'q', 0x6b4f: 'q', 0x6b58: 'c', 0x6b59: 's', 0x6b5b: 'h',
  0x6b6d: 'c', 0x6b7e: 'm', 0x6b91: 'j', 0x6b95: 'b', 0x6b96: 's', 0x6b99: 'm', 0x6ba8: 'h', 0x6bb8: 'ks', 0x6bbc: 'q', 0x6bbd: 'x',
  0x6bcc: 'w', 0x6bed: 'n', 0x6c0f: 'z', 0x6c1c: 'r', 0x6c36: 'c', 0x6c3f: 'j', 0x6c43: 'p', 0x6c4b: 'q', 0x6c4f: 't', 0x6c64: 's',
  0x6c65: 'j', 0x6c75: 'hc', 0x6c76: 'm', 0x6c78: 'p', 0x6c7c: 'y', 0x6c88: 'c', 0x6c8c: 'z', 0x6c93: 'd', 0x6c95: 'w', 0x6c97: 'p',
  0x6cb0: 'd', 0x6cb2: 't', 0x6cb5: 'l', 0x6cb6: 'c', 0x6cc4: 'y', 0x6cc6: 'd', 0x6cca: 'p', 0x6ccc: 'b', 0x6ccf: 's', 0x6cd1: 'a',
  0x6ce7: 's', 0x6cec: 'x', 0x6cf7: 's', 0x6cfa: 'p', 0x6cfd: 's', 0x6d12: 'x', 0x6d13: 'qz', 0x6d1d: 'ye', 0x6d1e: 't', 0x6d2f: 'j',
  0x6d45: 'j', 0x6d4d: 'k', 0x6d52: 'x', 0x6d5a: 'x', 0x6d67: 'c', 0x6d72: 'h', 0x6d7d: 'n', 0x6d8c: 'c', 0x6d92: 'y', 0x6da1: 'g',
  0x6dad: 't', 0x6db3: 'n', 0x6db4: 'y', 0x6dc1: 'j', 0x6dcc: 'c', 0x6dd6: 'cz', 0x6de2: 'x', 0x6de8: 'c', 0x6df0: 's', 0x6df2: 'h',
  0x6df3: 'z', 0x6e02: 'm', 0x6e03: 'l', 0x6e11: 's', 0x6e1e: 'w', 0x6e20: 'j', 0x6e26: 'g', 0x6e27: 't', 0x6e2f: 'j', 0x6e39: 'q',
  0x6e4f: 'mx', 0x6e63: 'h', 0x6e6a: 'n', 0x6e6b: 'j', 0x6e6c: 'j', 0x6e6f: 's', 0x6e74: 'p', 0x6e77: 'h', 0x6e83: 'h', 0x6e84: 'h',
  0x6e8e: 'g', 0x6e93: 'nx', 0x6e9a: 't', 0x6eb1: 'q', 0x6ec0: 'x', 0x6ec8: 'x', 0x6eca: 'x', 0x6ece: 'y', 0x6edc: 'h', 0x6ee7: 'x',
  0x6ef8: 'x', 0x6f0e: 's', 0x6f19: 'z', 0x6f28: 'p', 0x6f2f: 't', 0x6f30: 'b', 0x6f34: 's', 0x6f37: 'k', 0x6f40: 'z', 0x6f48: 'z',
  0x6f50: 'q', 0x6f52: 'x', 0x6f62: 'g', 0x6f68: 'z', 0x6f6c: 's', 0x6f70: 'h', 0x6f73: 'z', 0x6f84: 'd', 0x6f8d: 'z', 0x6f92: 'g',
  0x6f9a: 'y', 0x6fa0: 's', 0x6fa4: 's', 0x6fab: 'm', 0x6fae: 'h', 0x6fb9: 't', 0x6fc4: 'w', 0x6fc6: 'f', 0x6fc8: 's', 0x6fce: 't',
  0x6fd4: 'n', 0x6fde: 'p', 0x6fe2: 'z', 0x6fec: 'x', 0x6fed: 'k', 0x6ffb: 'd', 0x6ffc: 'p', 0x6ffd: 'c', 0x7011: 'b', 0x7013: 'd',
  0x7022: 'd', 0x7024: 'w', 0x7027: 's', 0x7033: 'j', 0x7042: 'j', 0x7052: 'c', 0x7059: 't', 0x7065: 'q', 0x706c: 'b', 0x7079: 'y',
  0x7083: 'b', 0x7085: 'g', 0x7090: 'f', 0x70aa: 'c', 0x70ae: 'b', 0x70b0: 'f', 0x70b6: 'q', 0x70c4: 'y', 0x70d4: 'd', 0x70f0: 'p',
  0x70f2: 'c', 0x70fb: 's', 0x7104: 'x', 0x7106: 'y', 0x710c: 'q', 0x710e: 'c', 0x710f: 'q', 0x7118: 'd', 0x7123: 'j', 0x7125: 'a',
  0x7127: 'c', 0x712c: 'y', 0x712f: 'z', 0x7138: 'y', 0x713d: 'y', 0x7147: 'yx', 0x714d: 'q', 0x7154: 's', 0x7155: 'y', 0x7160: 'z',
  0x717e: 'y', 0x7187: 'x', 0x719c: 'z', 0x719d: 'a', 0x71a2: 'p', 0x71a3: 's', 0x71af: 'r', 0x71c0: 'd', 0x71cb: 'zq', 0x71d1: 'd',
  0x71e4: 'l', 0x7203: 'y', 0x7213: 'x', 0x7251: 'm', 0x725e: 'l', 0x726b: 'q', 0x7270: 'c', 0x7286: 'z', 0x728d: 'q', 0x729b: 'l',
  0x72ae: 'q', 0x72b3: 'b', 0x72b4: 'h', 0x72ba: 'g', 0x72bb: 'f', 0x72bf: 'h', 0x72cb: 'qc', 0x72cc: 's', 0x72cf: 'y', 0x72e2: 'm',
  0x72e7: 's', 0x72ea: 'd', 0x72f5: 'd', 0x72f6: 's', 0x7308: 'p', 0x730f: 'y', 0x731a: 'w', 0x7330: 'jq', 0x7332: 'xg', 0x7335: 'p',
  0x733c: 'p', 0x734b: 'g', 0x735f: 'x', 0x7361: 'x', 0x7366: 'lx', 0x7371: 'p', 0x7373: 'r', 0x7376: 'y', 0x737f: 'y', 0x7387: 's',
  0x739a: 'c', 0x739f: 'w', 0x73a2: 'f', 0x73a7: 'y', 0x73aa: 'q', 0x73b1: 'c', 0x73b5: 'g', 0x73c6: 't', 0x73c7: 'j', 0x73e2: 'k',
  0x73f6: 't', 0x7401: 'q', 0x7415: 'p', 0x7417: 's', 0x741f: 'w', 0x7423: 'p', 0x744e: 'j', 0x7452: 'dy', 0x7471: 'z', 0x7472: 'c',
  0x7478: 'p', 0x7479: 's', 0x7485: 's', 0x749a: 'q', 0x74af: 'k', 0x74b7: 'f', 0x74b8: 'p', 0x74be: 'z', 0x74d5: 'x', 0x74d7: 'w',
  0x74db: 'y', 0x74df: 'p', 0x74e1: 'h', 0x74e8: 'h', 0x7534: 'z', 0x7538: 'ts', 0x753a: 'd', 0x753c: 'd', 0x7541: 'q', 0x7550: 'b',
  0x7557: 'f', 0x755c: 'x', 0x755f: 'j', 0x7560: 't', 0x7564: 'cs', 0x7568: 'p', 0x756a: 'p', 0x756c: 'y', 0x7586: 'q', 0x758b: 'ys',
  0x758c: 'q', 0x7590: 'z', 0x7591: 'n', 0x7599: 'y', 0x759f: 'y', 0x75a6: 'x', 0x75a8: 'x', 0x75ba: 'b', 0x75c1: 'd', 0x75cb: 'c',
  0x75cf: 'y', 0x75d1: 's', 0x75ed: 'p', 0x75f3: 'l', 0x75f6: 'd', 0x75f7: 'ye', 0x75fe: 'e', 0x7608: 'c', 0x7615: 'x', 0x7623: 'h',
  0x7627: 'y', 0x7628: 'c', 0x7644: 'j', 0x7650: 'w', 0x7680: 'b', 0x7685: 'b', 0x768b: 'h', 0x7690: 'y', 0x76aa: 'b', 0x76bb: 'c',
  0x76bd: 'd', 0x76d6: 'h', 0x76db: 'c', 0x76e9: 'c', 0x76f3: 'w', 0x76f7: 'x', 0x76fb: 'p', 0x7701: 'x', 0x7703: 'h', 0x7711: 'a',
  0x7717: 'xk', 0x7719: 'c', 0x7723: 't', 0x772a: 'f', 0x7730: 'z', 0x7734: 's', 0x7744: 'sx', 0x7749: 'z', 0x775f: 'z', 0x7765: 'b',
  0x776a: 'zg', 0x7786: 'wk', 0x7789: 'j', 0x778f: 'h', 0x77a4: 'r', 0x77af: 'x', 0x77b4: 'm', 0x77b6: 'k', 0x77bf: 'j', 0x77c3: 'c',
  0x77c6: 'y', 0x77cc: 'g', 0x77d4: 'q', 0x77dc: 'gq', 0x77dd: 'qg', 0x77de: 'xj', 0x77f3: 'd', 0x77fc: 'qk', 0x7809: 'x', 0x780f: 'bf',
  0x7822: 'k', 0x7844: 'g', 0x784c: 'l', 0x7854: 'h', 0x7859: 'a', 0x785e: 'k', 0x7865: 'b', 0x7867: 't', 0x787e: 'cd', 0x7882: 'c',
  0x788a: 'z', 0x788f: 'x', 0x7899: 'g', 0x78a3: 'y', 0x78ae: 'd', 0x78bf: 'x', 0x78c3: 't', 0x78c5: 'p', 0x78c6: 'kg', 0x78c8: 'k',
  0x78cd: 'qy', 0x78cf: 'q', 0x78d1: 'ag', 0x78dd: 'q', 0x78e9: 'z', 0x78fb: 'b', 0x78fc: 's', 0x7909: 'q', 0x790a: 'h', 0x7910: 'h',
  0x7918: 'q', 0x7947: 'z', 0x794a: 'f', 0x7955: 'm', 0x796d: 'z', 0x7971: 'l', 0x7985: 's', 0x7986: 'p', 0x7993: 's', 0x7994: 't',
  0x79aa: 'c', 0x79ba: 'o', 0x79c5: 'n', 0x79c7: 'y', 0x79cd: 'c', 0x79cf: 'm', 0x79d8: 'b', 0x79ee: 'k', 0x79f2: 'z', 0x79f3: 'k',
  0x79ff: 'p', 0x7a04: 'z', 0x7a0c: 's', 0x7a18: 'q', 0x7a21: 's', 0x7a27: 'q', 0x7a2b: 'b', 0x7a34: 'jl', 0x7a35: 'j', 0x7a3d: 'q',
  0x7a47: 'c', 0x7a58: 'r', 0x7a5b: 'b', 0x7a5c: 'z', 0x7a6e: 'p', 0x7a71: 'j', 0x7a73: 'z', 0x7a8b: 'z', 0x7a8c: 'l', 0x7a90: 'g',
  0x7a95: 'y', 0x7aa8: 'y', 0x7ab4: 'dy', 0x7abc: 'k', 0x7abd: 'c', 0x7abe: 'c', 0x7ad0: 'q', 0x7ad8: 'k', 0x7ae7: 'z', 0x7af2: 'z',
  0x7afa: 'd', 0x7afb: 'j', 0x7b0d: 'r', 0x7b12: 'jh', 0x7b13: 'p', 0x7b1a: 'xn', 0x7b60: 'j', 0x7b81: 'bf', 0x7b84: 'b', 0x7b88: 'c',
  0x7b89: 'd', 0x7b8c: 'd', 0x7b90: 'q', 0x7b98: 'q', 0x7ba2: 'w', 0x7bb7: 'y', 0x7bb9: 'c', 0x7bbe: 'sq', 0x7be2: 'l', 0x7be7: 'h',
  0x7bec: 'c', 0x7bf4: 'z', 0x7bf8: 'c', 0x7bf9: 's', 0x7bfb: 'b', 0x7bff: 'z', 0x7c0e: 'j', 0x7c28: 'z', 0x7c48: 'j', 0x7c53: 'pb',
  0x7c86: 'c', 0x7c87: 'j', 0x7c98: 'z', 0x7ca3: 's', 0x7ca5: 'y', 0x7cf8: 's', 0x7cfb: 'j', 0x7d05: 'g', 0x7d07: 'g', 0x7d15: 'b',
  0x7d3e: 'z', 0x7d53: 'k', 0x7d54: 'm', 0x7d59: 'h', 0x7d5c: 'x', 0x7d5f: 's', 0x7d60: 'a', 0x7d63: 'p', 0x7d66: 'j', 0x7d67: 'd',
  0x7d69: 'd', 0x7d6f: 'h', 0x7d7a: 'z', 0x7d7b: 'm', 0x7d84: 'w', 0x7d85: 'x', 0x7d96: 'x', 0x7d9d: 'l', 0x7da8: 'q', 0x7daa: 'z',
  0x7db8: 'g', 0x7dc2: 'c', 0x7ddd: 'q', 0x7ddf: 'c', 0x7de4: 'y', 0x7df0: 'xs', 0x7df6: 'p', 0x7df7: 'g', 0x7dfa: 'w', 0x7dfc: 'w',
  0x7e0e: 'h', 0x7e12: 's', 0x7e15: 'w', 0x7e17: 's', 0x7e33: 'j', 0x7e41: 'p', 0x7e46: 'l', 0x7e47: 'z', 0x7e6b: 'j', 0x7e70: 'sz',
  0x7e73: 'z', 0x7e75: 'tc', 0x7e80: 'f', 0x7e85: 'l', 0x7e95: 'x', 0x7e9a: 'sx', 0x7ea2: 'g', 0x7ea4: 'q', 0x7ea5: 'g', 0x7eb0: 'b',
  0x7eb6: 'g', 0x7ed9: 'j', 0x7f09: 'q', 0x7f0a: 'y', 0x7f0f: 'p', 0x7f1e: 'c', 0x7f2a: 'l', 0x7f32: 's', 0x7f34: 'z', 0x7f62: 'p',
  0x7f77: 'p', 0x7f8a: 'x', 0x7f8f: 'x', 0x7f99: 'g', 0x7f9b: 'x', 0x7fab: 'k', 0x7fac: 'xy', 0x7fbe: 'g', 0x7fcd: 'b', 0x7fd1: 'y',
  0x7fdf: 'd', 0x7fe2: 'z', 0x7ff5: 'q', 0x8006: 's', 0x800e: 'n', 0x800f: 'n', 0x8011: 'd', 0x8019: 'b', 0x801b: 's', 0x801d: 'c',
  0x8049: 'tz', 0x804f: 'n', 0x8051: 'z', 0x805c: 'z', 0x807b: 'j', 0x8091: 'd', 0x80a3: 'q', 0x80ab: 'c', 0x80b6: 'b', 0x80c7: 'b',
  0x80cf: 'z', 0x80d0: 'k', 0x80d5: 'z', 0x80f2: 'h', 0x80ff: 'k', 0x8126: 't', 0x8127: 'j', 0x812f: 'f', 0x814a: 'x', 0x814c: 'a',
  0x8180: 'p', 0x8194: 'b', 0x819e: 'c', 0x81b0: 'p', 0x81b4: 'h', 0x81bb: 'd', 0x81c8: 'g', 0x81d2: 'y', 0x81e1: 'l', 0x81e4: 'x',
  0x81e6: 'j', 0x81e9: 'j', 0x81ed: 'x', 0x81f1: 'b', 0x81f7: 'z', 0x81f8: 'j', 0x822c: 'p', 0x8274: 'b', 0x827d: 'q', 0x827e: 'y',
  0x828d: 'q', 0x8290: 'x', 0x8298: 'b', 0x829a: 'c', 0x82a5: 'g', 0x82a7: 'z', 0x82b2: 'h', 0x82b4: 'h', 0x82c2: 'y', 0x82d0: 't',
  0x82d5: 's', 0x82d9: 'j', 0x82db: 'h', 0x82e3: 'q', 0x82e7: 'n', 0x82e9: 'b', 0x82f4: 'c', 0x82fc: 'r', 0x8304: 'j', 0x8308: 'c',
  0x830b: 'd', 0x831c: 'x', 0x8337: 'p', 0x8351: 't', 0x8360: 'j', 0x8365: 'x', 0x8368: 'x', 0x8391: 'f', 0x8398: 'x', 0x839e: 'g',
  0x83a4: 's', 0x83a6: 'x', 0x83a9: 'f', 0x83ac: 'm', 0x83b6: 'l', 0x83c0: 'y', 0x83c6: 'c', 0x83cd: 'r', 0x83e8: 's', 0x83ec: 'z',
  0x83ed: 'zc', 0x83f3: 'j', 0x83f9: 'j', 0x83fb: 'm', 0x845a: 'r', 0x8470: 's', 0x8498: 'n', 0x849d: 'h', 0x84a3: 's', 0x84a9: 'j',
  0x84cb: 'h', 0x84d4: 'z', 0x84e7: 't', 0x84f2: 'qf', 0x84fb: 'j', 0x8513: 'w', 0x851a: 'y', 0x8522: 'b', 0x8541: 'x', 0x8543: 'b',
  0x8581: 'a', 0x858b: 'z', 0x858d: 'l', 0x8594: 's', 0x859f: 'l', 0x85a7: 'h', 0x85b3: 'w', 0x85b5: 'c', 0x85b6: 'm', 0x85ba: 'q',
  0x85c3: 'h', 0x85c7: 'x', 0x85cb: 'z', 0x85cf: 'z', 0x85e8: 'p', 0x85f8: 'z', 0x8677: 'h', 0x8679: 'j', 0x867e: 'h', 0x8684: 'b',
  0x8694: 'z', 0x8696: 'w', 0x8697: 'q', 0x86a3: 'z', 0x86bc: 'qx', 0x86be: 'p', 0x86c7: 'y', 0x86d2: 'l', 0x86d6: 'b', 0x86e1: 'x',
  0x86e4: 'g', 0x86ea: 'n', 0x86f8: 'x', 0x86fe: 'y', 0x8721: 'z', 0x8764: 'q', 0x8766: 'h', 0x8787: 'q', 0x8795: 'p', 0x879b: 'x',
  0x879d: 'h', 0x87ab: 'z', 0x87b2: 'd', 0x87b6: 'j', 0x87b9: 'c', 0x87e6: 'f', 0x87eb: 'x', 0x884c: 'h', 0x8870: 'c', 0x888c: 'p',
  0x8894: 'k', 0x88a6: 'j', 0x88ab: 'p', 0x88b2: 'n', 0x88b3: 'qdn', 0x88b7: 'q', 0x88b8: 'z', 0x88b9: 'm', 0x88d3: 'g', 0x88e8: 'p',
  0x88ef: 'c', 0x88f3: 'c', 0x88f7: 'g', 0x88fa: 'a', 0x88fc: 'x', 0x891a: 'z', 0x8983: 't', 0x898b: 'x', 0x8995: 'm', 0x89b5: 'b',
  0x89c1: 'x', 0x89df: 'x', 0x89e3: 'x', 0x89e7: 'x', 0x89ed: 'q', 0x89f7: 'h', 0x8a52: 'd', 0x8a82: 't', 0x8a83: 'c', 0x8a92: 'x',
  0x8aaa: 'y', 0x8ab3: 'j', 0x8aba: 'l', 0x8abf: 't', 0x8ac0: 'b', 0x8ace: 'c', 0x8ad4: 'j', 0x8ad5: 'x', 0x8adf: 'd', 0x8ae3: 'g',
  0x8af0: 'sa', 0x8b58: 'z', 0x8b82: 'x', 0x8b89: 't', 0x8bb8: 'h', 0x8bc6: 'z', 0x8bd2: 'd', 0x8be6: 'y', 0x8bea: 'c', 0x8bf4: 'y',
  0x8bf6: 'x', 0x8c03: 'dz', 0x8c0c: 's', 0x8c37: 'y', 0x8c48: 'k', 0x8c63: 'y', 0x8c88: 'h', 0x8c89: 'h', 0x8c97: 'l', 0x8cb8: 't',
  0x8cc8: 'g', 0x8cef: 'm', 0x8d03: 'z', 0x8d1b: 'z', 0x8d3e: 'g', 0x8d83: 't', 0x8d84: 'q', 0x8d8b: 'c', 0x8d8f: 'h', 0x8d9e: 'j',
  0x8da0: 'z', 0x8da3: 'c', 0x8da8: 'c', 0x8daf: 't', 0x8db6: 'w', 0x8db9: 'j', 0x8dbd: 'p', 0x8dc1: 'b', 0x8dc8: 'c', 0x8dd5: 't',
  0x8dd8: 'b', 0x8dd9: 'q', 0x8de2: 'c', 0x8df0: 'p', 0x8dfe: 'c', 0x8e4a: 'x', 0x8e62: 'z', 0x8e72: 'c', 0x8ea0: 's', 0x8eca: 'c',
  0x8ecb: 'zg', 0x8ed3: 'g', 0x8efc: 'd', 0x8f66: 'j', 0x8f67: 'zg', 0x8f97: 'z', 0x8f9f: 'b', 0x8fba: 'b', 0x8fcb: 'k', 0x8fe3: 'l',
  0x8fec: 'w', 0x8ffd: 'd', 0x9002: 'k', 0x9046: 'd', 0x9057: 'w', 0x9069: 'dz', 0x908c: 'c', 0x909f: 'h', 0x90aa: 'y', 0x90c2: 'h',
  0x90c4: 'q', 0x90c7: 'x', 0x90d7: 'x', 0x90e6: 'z', 0x90e9: 'a', 0x9142: 'c', 0x9147: 'c', 0x9162: 'z', 0x9166: 'p', 0x9188: 'd',
  0x9194: 'c', 0x9197: 'f', 0x91b1: 'f', 0x91b3: 's', 0x91b6: 'lx', 0x91cd: 'c', 0x91d0: 'x', 0x91e5: 'j', 0x91ea: 'h', 0x91eb: 'w',
  0x91f0: 'j', 0x91f6: 'y', 0x91fc: 'j', 0x91fd: 'z', 0x9200: 'p', 0x927c: 'p', 0x927f: 'k', 0x9284: 'j', 0x9289: 's', 0x928a: 'h',
  0x9290: 'l', 0x9297: 'x', 0x929a: 'ty', 0x929b: 'ktg', 0x92b4: 'z', 0x92b8: 'n', 0x92bd: 'ktg', 0x92be: 'g', 0x92bf: 'y', 0x92c0: 'd',
  0x92c4: 'j', 0x92cc: 'd', 0x92d1: 'c', 0x92d6: 't', 0x92d7: 'x', 0x92d8: 'h', 0x92dc: 'c', 0x92de: 'j', 0x92f7: 'n', 0x92fa: 'w',
  0x9389: 't', 0x9390: 'z', 0x9391: 'tg', 0x9397: 'c', 0x9398: 'l', 0x939e: 'p', 0x93ab: 'j', 0x93ac: 'h', 0x93c3: 'c', 0x93d2: 'sc',
  0x93d5: 'a', 0x93e9: 'z', 0x93f8: 'sr', 0x93fe: 'x', 0x943a: 'c', 0x9491: 'x', 0x94ad: 'd', 0x94af: 'p', 0x94bf: 't', 0x94c5: 'y',
  0x94db: 'c', 0x94e4: 'd', 0x94e6: 'ktg', 0x94ea: 'k', 0x94eb: 'dt', 0x952c: 'x', 0x9549: 'l', 0x9550: 'g', 0x9561: 'cx', 0x9577: 'z',
  0x957f: 'z', 0x9584: 's', 0x9588: 'b', 0x9592: 'j', 0x959c: 'k', 0x959e: 'g', 0x95a4: 'g', 0x95a7: 'x', 0x95aa: 'x', 0x95bc: 'y',
  0x95c2: 'jx', 0x95c6: 'p', 0x95cd: 's', 0x95db: 'c', 0x95de: 'h', 0x95df: 'st', 0x95ec: 'b', 0x9607: 's', 0x960f: 'y', 0x961a: 'h',
  0x963d: 'd', 0x963f: 'e', 0x9642: 'p', 0x964d: 'x', 0x9676: 'y', 0x9683: 's', 0x968a: 'z', 0x968b: 'd', 0x9691: 'qa', 0x9693: 'd',
  0x9697: 'k', 0x96a9: 'a', 0x96b3: 'd', 0x96b8: 'd', 0x96b9: 'cw', 0x96da: 'h', 0x96df: 'x', 0x96ed: 'x', 0x96fa: 'm', 0x9753: 'j',
  0x975a: 'l', 0x9769: 'j', 0x9788: 'ts', 0x9795: 'y', 0x9798: 's', 0x9799: 'x', 0x979d: 'z', 0x979e: 'b', 0x97a2: 'd', 0x97b0: 'y',
  0x97ce: 'w', 0x97d8: 'x', 0x97eb: 'w', 0x983b: 'p', 0x9888: 'g', 0x9889: 'x', 0x988c: 'g', 0x9891: 'b', 0x98a4: 'z', 0x98a9: 'd',
  0x98b0: 'f', 0x98df: 'y', 0x98ec: 'j', 0x98f3: 't', 0x98f4: 's', 0x995f: 'n', 0x9967: 'x', 0x9979: 'l', 0x9987: 'z', 0x99a7: 'w',
  0x99ae: 'p', 0x99b1: 'd', 0x99b2: 'z', 0x99b6: 's', 0x99b8: 'j', 0x99c3: 'j', 0x99c4: 'd', 0x99d8: 'd', 0x9a6e: 'd', 0x9a80: 't',
  0x9aa0: 'b', 0x9ab3: 'm', 0x9ab9: 'q', 0x9ac8: 'p', 0x9ac9: 'j', 0x9af2: 'p', 0x9afa: 'y', 0x9b32: 'l', 0x9b86: 'c', 0x9b98: 'd',
  0x9ba5: 'g', 0x9bad: 'xwk', 0x9bc6: 'b', 0x9be3: 's', 0x9c84: 'g', 0x9c91: 'x', 0x9cad: 'z', 0x9cc3: 'x', 0x9cdc: 'g', 0x9ce3: 's',
  0x9ce5: 'd', 0x9ced: 'z', 0x9cf1: 'hy', 0x9cfa: 'g', 0x9cfb: 'f', 0x9cfd: 'qz', 0x9d97: 'c', 0x9d99: 'c', 0x9d9d: 'b', 0x9da1: 'j',
  0x9da3: 'b', 0x9da8: 'z', 0x9dac: 'q', 0x9dbb: 'h', 0x9dbd: 'x', 0x9e44: 'g', 0x9e58: 'g', 0x9e83: 'p', 0x9e86: 'c', 0x9e87: 'q',
  0x9e95: 'q', 0x9eee: 's', 0x9ef0: 'y', 0x9ef5: 'z', 0x9f02: 'z', 0x9f4a: 'z', 0x9f50: 'jz', 0x9f82: 'k', 0x9f88: 'k', 0x9f8f: 'w',
  0x9f9c: 'jq', 0x9f9f: 'jq'
};
