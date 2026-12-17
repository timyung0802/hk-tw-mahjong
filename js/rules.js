/**
 * js/rules.js
 * House rules configuration, HK-TW Mahjong Fan Reference catalog,
 * and the authentic 拉莊 (Pull / Snowball 1.5x) & 踢半 (Half-Kick) ledger engine.
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});

  const DEFAULT_RULES = {
    baseFan: 5,           // 底數 (預設 5 番底)
    pointPerFan: 2,       // 每番底分/籌碼 (例如 1 番 = 2 分)
    startingScore: 1000,  // 起始籌碼
    maxFanCap: 0,         // 0 = 無上限 (無限番), 可設 50 / 100
    enableLaTi: true,     // 啟用「拉莊」與「踢半」
    laMultiplier: 1.5,    // 連拉倍數 (預設 1.5 倍)
    enableDing: true,     // 啟用「叮牌」(聽牌宣告 +5番, 一發 +5番)
    enableLiku: true,     // 啟用「嚦咕嚦咕」(七對加一刻 40番)
    enable16Odd: true,    // 啟用「十六不搭」(40番)
    enableFlowerWin: true,// 啟用「八仙過海 / 七搶一」
    showTenpaiHint: true, // 顯示出牌聽牌提示
    soundEnabled: true,   // 麻雀音效
    voiceEnabled: true,   // 廣東話叫牌語音
    aiSpeed: 'normal'     // 'fast' | 'normal' | 'slow'
  };

  const STORAGE_KEY = 'hkmj_tw_rules_v1';

  function loadRules() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return Object.assign({}, DEFAULT_RULES);
      return Object.assign({}, DEFAULT_RULES, JSON.parse(raw));
    } catch (_) {
      return Object.assign({}, DEFAULT_RULES);
    }
  }

  function saveRules(rules) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
      }
    } catch (_) {
      // Ignore storage failures in private browsing
    }
  }

  /**
   * Authentic HK-TW Mahjong Fan Reference Catalog (for in-game 番數表)
   */
  const FAN_CATALOG = [
    {
      category: '基本與狀態類',
      items: [
        { name: '底數', fan: '5 番 (可調)', desc: '每次食糊必計之基本底數' },
        { name: '莊 / 連莊', fan: '1 + 2N 番', desc: '莊家贏或輸均計莊1番，每連一莊額外+2番' },
        { name: '自摸', fan: '1 番', desc: '自己摸到胡牌（已有上/碰/明槓）' },
        { name: '門前清', fan: '3 番', desc: '全副手牌無上、碰、明槓下食出銃' },
        { name: '不求人 (門清自摸)', fan: '5 番', desc: '門前清兼自摸食糊' },
        { name: '叮 (聽牌宣告)', fan: '5 番', desc: '聽牌時宣告叮牌，之後不可改牌' },
        { name: '即食 (一發)', fan: '5 番', desc: '宣告叮牌後一巡內即食糊' },
        { name: '海底撈月 / 河底撈魚', fan: '10 / 5 番', desc: '摸最後一張牌自摸，或食最後一張出銃' },
        { name: '槓上自摸 / 搶槓', fan: '5 / 5 番', desc: '開槓補牌即自摸，或搶別人加槓之牌食糊' },
        { name: '花上食糊', fan: '1 番', desc: '補花時摸到胡牌自摸' },
        { name: '全求人 / 半求人', fan: '15 / 8 番', desc: '五組全落地單釣出銃（全求）或自摸（半求）' }
      ]
    },
    {
      category: '花牌與平胡類',
      items: [
        { name: '正花 / 爛花', fan: '2 / 1 番', desc: '與門風對應之花（東1南2西3北4）為正花' },
        { name: '一台花', fan: '10 番', desc: '集齊春夏秋冬或梅蘭菊竹一套四隻花' },
        { name: '無花 / 無字', fan: '2 / 2 番', desc: '全手無花牌，或全手無字牌' },
        { name: '無字花', fan: '5 番', desc: '同時無字牌亦無花牌' },
        { name: '平胡', fan: '5 番', desc: '五組全順子，且將眼非三元牌、門風、圈風' },
        { name: '無字花大平胡', fan: '15 番', desc: '平胡 + 無字 + 無花完美結合' },
        { name: '獨獨 (真獨) / 假獨', fan: '2 / 1 番', desc: '單釣、嵌張或偏章獨聽為真獨；多聽但以獨位胡為假獨' },
        { name: '將眼', fan: '1 番', desc: '以二、五、八萬/筒/索作眼' },
        { name: '八仙過海 / 七搶一', fan: '40 / 30 番', desc: '集齊八隻花或七花搶最後一花直接食花糊' }
      ]
    },
    {
      category: '番子、順子與特色組合',
      items: [
        { name: '三元牌 / 圈風 / 門風', fan: '各 2 番', desc: '中、發、白、圈風、門風刻子（雙風計4番）' },
        { name: '明槓 / 暗槓', fan: '2 / 3 番', desc: '每組明槓或暗槓' },
        { name: '一般高 / 兩般高', fan: '3 / 10 番', desc: '同花色兩組相同順子（兩對則計兩般高）' },
        { name: '三般高 / 四般高', fan: '15 / 40 番', desc: '同花色三組或四組完全相同之順子' },
        { name: '三相逢', fan: '明10 / 暗15 番', desc: '萬筒索三門相同數字之順子（如234萬筒索）' },
        { name: '雜龍 (雜一條龍)', fan: '明8 / 暗12 番', desc: '三種花色拼成 123 + 456 + 789' },
        { name: '清龍 (一條龍)', fan: '明10 / 暗20 番', desc: '同一花色齊集 123 + 456 + 789' },
        { name: '老少', fan: '3 番', desc: '同一花色同時有 123 及 789 順子' },
        { name: '四歸一 / 四歸二', fan: '明5暗10 / 10 番', desc: '四張同款牌未開槓而分佈於不同組合內' },
        { name: '缺一門 / 五門齊', fan: '5 / 10 番', desc: '只缺一門數牌 / 萬筒索風箭五門俱全' },
        { name: '斷么九', fan: '5 番', desc: '全副牌皆為 2 至 8 數牌，無么九及字牌' },
        { name: '三兄弟 (三同刻)', fan: '15 番', desc: '萬筒索三門相同數字之刻子' }
      ]
    },
    {
      category: '大牌與極品牌型',
      items: [
        { name: '二 / 三 / 四 / 五暗刻', fan: '3 / 10 / 30 / 60 番', desc: '手牌中自摸或原本持有的暗刻數量' },
        { name: '對對糊', fan: '30 番', desc: '五組全為刻子或槓子' },
        { name: '混一色 / 清一色', fan: '30 / 80 番', desc: '單門數牌配字牌 / 純單門數牌' },
        { name: '混帶么 / 全帶么', fan: '15 / 30 番', desc: '每組及將眼皆帶么九（或含字牌）' },
        { name: '混老頭 / 清老頭', fan: '50 / 100 番', desc: '全由么九與字牌組成 / 全由么九組成' },
        { name: '小三元 / 大三元', fan: '20 / 40 番', desc: '中發白兩刻一眼 / 三刻齊全' },
        { name: '小四喜 / 大四喜', fan: '60 / 80 番', desc: '東南西北三刻一眼 / 四刻齊全' },
        { name: '嚦咕嚦咕', fan: '40 番', desc: '門前清，七對不同對子加一組刻子（共17張）' },
        { name: '十六不搭', fan: '40 番', desc: '門前清，七隻字牌加三門互不相鄰數牌及一對眼' },
        { name: '字一色 / 坎坎胡', fan: '100 / 100 番', desc: '全字牌 / 門前清五暗刻自摸' },
        { name: '十八羅漢', fan: '80 番', desc: '開足四組槓牌加一對眼食糊' },
        { name: '天胡 / 地胡 / 人胡', fan: '100 / 80 / 60 番', desc: '開局第一巡內即食糊之極品運氣牌' }
      ]
    }
  ];

  /**
   * 拉莊 & 踢半 (Pull & Half-Kick) Ledger Engine
   * Tracks pairwise directed pull debts: debts[winner][loser] = { fans, count }
   *
   * Authentic HK-TW rules:
   *  - When `winner` beats `loser` for `roundFans`:
   *    1. If `loser` previously had a pull debt ON `winner` (i.e. debts[loser][winner] > 0):
   *       `winner` performs **踢半 (Half-Kick)**!
   *       The old debt owed by `winner` to `loser` is cut in half (`Math.ceil(old / 2)`),
   *       settled immediately (transferring points from winner to loser), and cleared!
   *       Then `winner` begins a fresh 拉1 against `loser` for `roundFans` (or settles immediately if LaTi disabled).
   *    2. Else if `winner` already had a pull on `loser` (debts[winner][loser] > 0):
   *       Snowball! `newFans = Math.ceil(oldFans * 1.5) + roundFans`, `count += 1` (拉2, 拉3...).
   *    3. Else:
   *       Start 拉1: `debts[winner][loser] = { fans: roundFans, count: 1 }`.
   *  - Also supports manual 「收數」(cash out any pull you hold) or automatic settle on end of game.
   *  - Note: When a third player wins (neither A nor B), existing unrelated A<->B pulls stay open until kicked or cashed out (just like real 逐家拉!).
   */
  class LaTiLedger {
    constructor() {
      this.reset();
    }

    reset() {
      // debts[creditor][debtor] = { fans: number, count: number } | null
      this.debts = [
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null]
      ];
    }

    getDebt(creditor, debtor) {
      return this.debts[creditor][debtor];
    }

    getAllActiveDebts() {
      const list = [];
      for (let c = 0; c < 4; c++) {
        for (let d = 0; d < 4; d++) {
          if (this.debts[c][d]) {
            list.push({
              creditor: c,
              debtor: d,
              fans: this.debts[c][d].fans,
              count: this.debts[c][d].count
            });
          }
        }
      }
      return list;
    }

    /**
     * Record a win of `winner` over `losers` (array of { seat, fans }).
     * Returns detailed events and immediate point deltas for each seat.
     */
    recordWin(winner, loserPayments, rules) {
      const pointDeltas = [0, 0, 0, 0];
      const events = [];
      const mult = rules.laMultiplier || 1.5;
      const ppf = rules.pointPerFan || 2;

      for (const lp of loserPayments) {
        const loser = lp.seat;
        const fans = lp.fans;

        if (!rules.enableLaTi) {
          const pts = fans * ppf;
          pointDeltas[winner] += pts;
          pointDeltas[loser] -= pts;
          events.push({
            type: 'direct',
            winner,
            loser,
            fans,
            points: pts,
            text: `即時結算 ${fans} 番（${pts} 分）`
          });
          continue;
        }

        // Check if loser currently holds a pull debt on winner -> 踢半!
        const reverseDebt = this.debts[loser][winner];
        if (reverseDebt) {
          const kickedFans = Math.ceil(reverseDebt.fans / 2);
          const kickedPts = kickedFans * ppf;
          // Winner pays half of the old accumulated debt to loser to clear it!
          pointDeltas[winner] -= kickedPts;
          pointDeltas[loser] += kickedPts;
          this.debts[loser][winner] = null;

          events.push({
            type: 'kick',
            kicker: winner,
            target: loser,
            oldFans: reverseDebt.fans,
            oldCount: reverseDebt.count,
            settledFans: kickedFans,
            settledPoints: kickedPts,
            text: `踢半！原欠拉${reverseDebt.count}（${reverseDebt.fans}番）斬半找數 ${kickedFans}番（-${kickedPts}分）`
          });
        }

        // Now apply winner's pull onto loser
        const existing = this.debts[winner][loser];
        if (existing) {
          const escalated = Math.ceil(existing.fans * mult);
          const nextFans = escalated + fans;
          const nextCount = existing.count + 1;
          this.debts[winner][loser] = { fans: nextFans, count: nextCount };

          events.push({
            type: 'pull_continue',
            creditor: winner,
            debtor: loser,
            prevFans: existing.fans,
            escalatedFans: escalated,
            addedFans: fans,
            totalFans: nextFans,
            count: nextCount,
            text: `連拉！拉${nextCount}：${existing.fans}×${mult} + ${fans} = 記帳 ${nextFans} 番`
          });
        } else {
          this.debts[winner][loser] = { fans, count: 1 };
          events.push({
            type: 'pull_start',
            creditor: winner,
            debtor: loser,
            totalFans: fans,
            count: 1,
            text: `拉1：記帳 ${fans} 番（暫不找數）`
          });
        }
      }

      return { pointDeltas, events };
    }

    /**
     * Cash out a specific pull debt (收數).
     */
    cashOut(creditor, debtor, rules) {
      const debt = this.debts[creditor][debtor];
      if (!debt) return null;
      const ppf = rules.pointPerFan || 2;
      const pts = debt.fans * ppf;
      this.debts[creditor][debtor] = null;
      return {
        creditor,
        debtor,
        fans: debt.fans,
        count: debt.count,
        points: pts
      };
    }

    /**
     * Cash out all active debts (e.g., end of 4-wind circle / 完雀).
     */
    cashOutAll(rules) {
      const results = [];
      for (let c = 0; c < 4; c++) {
        for (let d = 0; d < 4; d++) {
          if (this.debts[c][d]) {
            results.push(this.cashOut(c, d, rules));
          }
        }
      }
      return results;
    }
  }

  HKMJ.Rules = {
    DEFAULT_RULES,
    FAN_CATALOG,
    loadRules,
    saveRules,
    LaTiLedger
  };
})(typeof window !== 'undefined' ? window : global);
