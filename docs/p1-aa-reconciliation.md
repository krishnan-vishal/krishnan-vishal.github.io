# P1 production reconciliation · 2026-12-18 UTC

Baseline 149df837 (#1074). Read-only source_registry snapshot at 06:20 UTC contained 29 GREEN, 273 AMBER and 2 disabled. Excluded 133 unconfigured pending bank-directory classifications. The remaining 140 rows below are disjoint. The 37 without an endpoint include reference records and require scope review. Candidate links were opened on 18 December and remain untested by AA. Check identity, redirects, article extraction and publisher restrictions before any registry change.

The existing verifiedAmberInstitution predicate accepted 39 of 103 configured rows. Latest qualification receipts before 06:21 showed 14 failures and 25 successful runs. A 30-day check returned just one successful proof-bearing run across AMBER. No two-run promotion demonstrated. Recent successful probes produced 788 non-null canonical observations over 90 distinct source/URL pairs in a rolling day. Compare the ratio after release alongside new independent proofs, GREEN transitions and GA publication receipts.

Of 64 ineligible rows, 42 lacked a trusted domain match. The 22 domain overlaps include 19 T3 central-bank records, two discovery-only associations and a UAE record requiring verification status review. Preserve trust tiers and require independent corroboration. No publication permission follows from a domain overlap.

| Source ID | Publisher | Qualification or remaining gap |
|---|---|---|
| BANK-THA-KBANK-026 | KASIKORNBANK | no domain match |
| CB-ARE-ED-026 | Central Bank of the UAE | review identity |
| CB-HKG-ED-026 | Hong Kong Monetary Authority | Eligible · SUCCESS |
| CB-JPN-ED-026 | Bank of Japan | Eligible · SUCCESS |
| CB-KAZ-NBK | National Bank of Kazakhstan | Eligible · INDEX_FETCH_FAILED_HTTP_500 |
| CB-KOR-ED-026 | Bank of Korea | Eligible · INDEX_FETCH_FAILED_HTTP_404 |
| CB-MNG-ED-026 | Bank of Mongolia | Eligible · SUCCESS |
| CB-QAT-ED-026 | Qatar Central Bank | Eligible · INDEX_FETCH_FAILED_HTTP_502 |
| CB-SAU-ED-026 | Saudi Central Bank | Eligible · SUCCESS |
| CB-TLS-ED-026 | Banco Central de Timor-Leste | no domain match |
| CB-TWN-ED-026 | Central Bank of the Republic of China (Taiwan) | Eligible · SUCCESS |
| COMM-ADYEN-026 | Adyen | Eligible · SUCCESS |
| COMM-BOKU-026 | Boku | Eligible · INDEX_FETCH_FAILED_HTTP_404 |
| COMM-CHECKOUT-026 | Checkout.com | Eligible · AUTO_PUBLICATION_THRESHOLD_NOT_MET |
| COMM-COMPLYADV-026 | ComplyAdvantage | Eligible · SUCCESS |
| COMM-DBS-026 | DBS Bank | Eligible · SUCCESS |
| COMM-DLOCAL-026 | dLocal | Eligible · INDEX_FETCH_FAILED_HTTP_404 |
| COMM-EBANX-026 | EBANX | Eligible · SUCCESS |
| COMM-FSCOM-026 | fscom | Eligible · SOURCE_TIMESTAMP_MISSING |
| COMM-JPM-026 | J.P. Morgan Payments | Eligible · SUCCESS |
| COMM-MASTERCARD-026 | Mastercard | Eligible · INDEX_FETCH_FAILED_HTTP_403 |
| COMM-MONEYGRAM-026 | MoneyGram | Eligible · SUCCESS |
| COMM-NIUM-026 | Nium | Eligible · SOURCE_TIMESTAMP_MISSING |
| COMM-PAYMENTGENES-026 | PaymentGenes | Eligible · SOURCE_TIMESTAMP_MISSING |
| COMM-PAYONEER-026 | Payoneer Global Inc. | Eligible · INDEX_FETCH_FAILED_HTTP_403 |
| COMM-PPRO-026 | PPRO | Eligible · INDEX_FETCH_FAILED_HTTP_403 |
| COMM-REMITLY-026 | Remitly Global, Inc | Eligible · SUCCESS |
| COMM-REVOLUT-026 | Revolut | Eligible · INDEX_FETCH_FAILED_HTTP_403 |
| COMM-SC-026 | Standard Chartered | Eligible · INSUFFICIENT_PAYMENTS_RELEVANCE |
| COMM-SUMSUB-026 | Sumsub | Eligible · SUCCESS |
| COMM-TERRAPAY-026 | TerraPay | Eligible · INDEX_FETCH_FAILED_HTTP_403 |
| COMM-THUNES-026 | Thunes | Eligible · INDEX_FETCH_FAILED_HTTP_403 |
| COMM-VISA-026 | Visa Inc. | Eligible · SUCCESS |
| COMM-WISE-026 | Wise | Eligible · INDEX_FETCH_FAILED_HTTP_404 |
| COMM-WU-026 | The Western Union Company | Eligible · fetch_errors=1; processing_errors=0 |
| DIR-0178146d655dbe074adb376eb9e0903e | Cámara Uruguaya de Fintech | endpoint missing |
| DIR-095439863f595b3e9458e85f2540c403 | Buna / Arab Regional Payments Clearing and Settlement Organization | no domain match |
| DIR-09a289d173128a263966b64f41c9a6be | India FinTech Forum | endpoint missing |
| DIR-0c7526c3b5ee54cebace5ae72eb82bd1 | Fintech Association of South Africa (FINASA) | no domain match |
| DIR-0f427c154a19117c46d40601dcec6720 | FITSPA Uganda | no domain match |
| DIR-11e80a6d6eef811da41367d147eb3de1 | FinTech Alliance.ph | no domain match |
| DIR-134e79a60c1ebe71ab9a61e9ec42526b | Egyptian FinTech Association / ecosystem source | endpoint missing |
| DIR-18af23b694a9dca3adebf07a540c171f | Swiss Finance Startups (SFS) | endpoint missing |
| DIR-1ad4d4efdba91a4cf2158ed661d4138b | Global FinTech Alliance - About | endpoint missing · [candidate](https://globalfintechalliance.com/news/) |
| DIR-1b88545c84fdbe8850ddee9161acb0da | Swiss FinTech Association | endpoint missing · [candidate](https://swissfinte.ch/category/press-releases/) |
| DIR-1bf3dbf788e1b0c17776d30728542844 | Qatar FinTech Hub (QFTH) | endpoint missing |
| DIR-2061fc003cc96a28b30ba3c2c395d8bb | Indonesia Fintech Association (AFTECH) | review identity |
| DIR-23144d8bdfba73a80f249599a98b2462 | National Bank of Romania | review identity |
| DIR-257c6f11540ed19acf29fc7bf113a42c | Emerging Payments Association Asia (EPAA) | endpoint missing |
| DIR-287a09028c2b42fa194d8423f639c882 | Central Bank of Bosnia and Herzegovina | review identity |
| DIR-294a0f4f3957b003490e99ab4323c2fe | Fintech Alliance Nepal (FAN) | no domain match |
| DIR-2b6ff01bbf961a27561a1150471fb127 | Kuwait Banking Association | no domain match |
| DIR-2b82a2a6b1f7a3931ee9041d289d3118 | Payments Canada | Eligible · SOURCE_TIMESTAMP_MISSING |
| DIR-32c1b88f83e40b10f399df744067b6f7 | Central Bank of the Republic of Uzbekistan | review identity |
| DIR-343e03fc8400fd70e3698867d050c0ca | ASEAN - Regional Payment Connectivity | endpoint missing |
| DIR-3b0d0e1df3b7d141f159a807d6db944f | Fintech Association of Nigeria (FintechNGR) | no domain match |
| DIR-3d0908db9ccaaac5f6585d62a918d51a | Gulf Payments Company - AFAQ | Eligible · AUTO_PUBLICATION_THRESHOLD_NOT_MET |
| DIR-3e4d96a6610d1298629f4eeb301fc89c | Vietnam Fintech Club (VietFintech, affiliated with VNBA) | endpoint missing |
| DIR-3e660a34b4afc82bc512b1e1ab7673d1 | MENA Fintech Association - Bahrain Chapter | endpoint missing |
| DIR-41c8b98f52637b24b6870300e50e4ab4 | Holland FinTech | no domain match |
| DIR-4235d04999ffd6efbd3692df5be3bf67 | Electronic Transactions Association (ETA) | endpoint missing · [candidate](https://electran.org/news-grid/) |
| DIR-44c0b4d03f46f426ef0966a994b34fae | Bank for International Settlements - BIS member central banks | endpoint missing |
| DIR-47dc734df1b8098243794a4a7d2b95a2 | Fintech Association of Malaysia (FAOM) | no domain match |
| DIR-491787e7fbc51cdbb786d1f6186750b3 | Copenhagen Fintech | no domain match |
| DIR-4b104726f2a200f5ebee6398d2779309 | FinTech Egypt / ecosystem platform | endpoint missing |
| DIR-4be539671370ccbfcbcad76fe2f2dd12 | Fintech Association of Kenya (FINTAK) | endpoint missing |
| DIR-4e7efa9bae54567f2a2449f21c1031e0 | Romanian Fintech Association | endpoint missing |
| DIR-51154111de0df911fe5c501ff9294363 | Global Finance & Technology Network (GFTN) | no domain match |
| DIR-52e4a56587ab37d8d517cc1ab79c6ed1 | Bulgarian Fintech Association | no domain match |
| DIR-5374b794f24710958520d1aa2c2e702e | Czech Fintech Association | endpoint missing |
| DIR-5a75fc057d7204a412667610bf98ddfb | Colombia Fintech | no domain match |
| DIR-5c6dcc98adf2356c8cf92a697d2a6d24 | Korea Fintech Industry Association (KORFIN) | endpoint missing · [candidate](https://korfin.kr/homepage/news/list/BRIEF) |
| DIR-5f6e7b7a18936d1a45cca727845b4720 | Fintech Perú | endpoint missing · [candidate](https://fintechperu.com/noticias/) |
| DIR-626a5714b548ddb45b747e2b4ac9dd3f | Asia FinTech Alliance (AFA) | endpoint missing |
| DIR-6ab4c914ec45d867876783f8e30709bb | FinTech Scotland | endpoint missing |
| DIR-6f54f2a11fefc4c5393259279d0c95e1 | Central Bank of Iceland | review identity |
| DIR-71e80b54431dad53b46c206428718261 | Fintech Saudi | endpoint missing |
| DIR-720790ce84611aed183836f154e92cae | FinteChile | no domain match |
| DIR-72a04e89de9bd79052db320452b28475 | Mongolian Fintech Association (MFA) | no domain match |
| DIR-733b0d4f78c796e5f87de4c9564e456d | Cámara Argentina Fintech | no domain match |
| DIR-7737c48528ccec516959f640d81fdfe1 | National Bank of Serbia | review identity |
| DIR-7b9020b4b85e99bec0796f64e012c102 | Cambodia Fintech Association (CFA) | endpoint missing |
| DIR-7f01fb102dcb5ef8bfdbec1af860c7aa | Global Digital Finance (GDF) | no domain match |
| DIR-7fe22146b6fb5753ed99c9659eab7ec4 | Fintechs Canada | no domain match |
| DIR-80ed19a31ee48608e3f784d1e59494c1 | Alliance for Financial Inclusion (AFI) | no domain match |
| DIR-814727b079491a5e4d124ba6880d0757 | Pakistan Fintech Network (PFN) | no domain match |
| DIR-819334c44fcad808181428e1e06f1fea | FinTech México | no domain match |
| DIR-870a0ed3eb65037cd31093016837be1b | ItaliaFintech | no domain match |
| DIR-8a16852025ed862aad91d61d7cf4ec39 | Bank of Thailand | review identity |
| DIR-8b0a4ce38cea75ab39bc51e7982f52e7 | The Payments Association | endpoint missing |
| DIR-8becd3162f206ff8507c9dad334b45e9 | Pan-African Payment and Settlement System (PAPSS) | Eligible · SUCCESS |
| DIR-93f5184c498a8b1c42f0b9efbef0d423 | FinTechNZ / New Zealand Financial Innovation and Technology Association | no domain match |
| DIR-99c1456c6bb047c361f5e084ccdd993d | Innovate Finance | endpoint missing |
| DIR-9e3b9ac315f18bee4d6d24a198f2f1df | Bank of Greece | review identity |
| DIR-a3e40bbbaac3e135addb3f25b115dc8a | European Digital Finance Association (EDFA) | no domain match |
| DIR-a43c71ae258049cd54ba6b201e682aae | FinTech Poland | no domain match |
| DIR-a5aaba063f7a28e757f9755426fae3a6 | FinTech Community Frankfurt / TechQuartier | no domain match |
| DIR-ab560a4d697bde7b57232c0d5dd3ac91 | Ghana Fintech and Payments Association | endpoint missing · [candidate](https://fintechgh.com/news) |
| DIR-abdf4bb3b2a45c3d1b455c0ba633abaf | FinTech Association of Sri Lanka (FASL) | endpoint missing |
| DIR-b12e6ba8dfa9db1cdba093183bf6abfc | Fintech Association of Japan (FAJ) | endpoint missing |
| DIR-b253dfcc266e888ba052a6fcb47f4b7c | Bahrain FinTech Bay | no domain match |
| DIR-b480b0d9d625166677329b281beb58ac | Fintech Association for Consumer Empowerment (FACE) | no domain match |
| DIR-b95cad3097bfda771395b9e33ee18406 | Institute of International Finance (IIF) - Digital Finance | endpoint missing |
| DIR-b9d8094fd12d6a2b1a92b0cfab57e387 | Bank of Lithuania | review identity |
| DIR-bc3e9383d6f79a08570b7bd5e601cd18 | KPMG - Pulse of Fintech Asia-Pacific | endpoint missing |
| DIR-bd21baffc66019bdc2123ba53b56e31c | Thai E-Payment Trade Association (TEPA) | no domain match |
| DIR-bd873ea3b5129c97eca211497ed0fdb2 | Bulgarian National Bank | review identity |
| DIR-be216f83c79a1a838b86762fbce77ff7 | American Fintech Council (AFC) | no domain match |
| DIR-bf2916fda285101796615c53afa37a35 | Bank of Finland | review identity |
| DIR-bf57dee58b84e2bd29053740620c614f | FinanceEstonia - FinTech | no domain match |
| DIR-c1dd197392b8dac534049971b7b829d0 | Banco de México | review identity |
| DIR-c28230db7ab6c758f9dcf1b7467ff7a9 | Banka Slovenije | review identity |
| DIR-c2bd7e0c09e94da962a5322be7557804 | FinTech Ireland | endpoint missing |
| DIR-c3e0acec7811127b2393492c43fa0637 | Banco Central de Chile | review identity |
| DIR-c61b0c713dcf1e917764c73254985d05 | Taiwan FinTech Association | endpoint missing |
| DIR-c6b4aef0e9e7e45128f91f7a35cbddb2 | Fintech Hub LT / ROCKIT ecosystem | endpoint missing |
| DIR-c85517f21a8ddbab00f6a9013c31ff01 | Portugal Fintech | endpoint missing |
| DIR-c8cbba665474d00c4d55e52f7b3b1522 | National Crowdfunding & Fintech Association of Canada (NCFA) | no domain match |
| DIR-cbd9457e8a356a206a094267440a58c2 | France FinTech | no domain match |
| DIR-ccff3ef0d7813ea62184fef934119985 | Bangladesh Bank | review identity |
| DIR-cf4b2aeeb892555f6588077a2534debe | FDATA Global | no domain match |
| DIR-d51acac8917ed420bd3d51a0ce7b469d | Africa Fintech Network (AFN) | endpoint missing |
| DIR-d52200e3a161d251ee2acd6fc70dbbe0 | Central Bank of Kuwait | review identity |
| DIR-e280feaa2e2850b5ad49a473d0bff370 | Fintech Iberoamérica | no domain match |
| DIR-e78ee289ed2fab17ea13b5a8df3d8f81 | ABFintechs | no domain match |
| DIR-e8753f38650a143a1eb7910019e657f6 | FinTech Association of Hong Kong (FTAHK) | review identity |
| DIR-eb3a555efa9e834139bde7dfc0ba6e63 | MENA Fintech Nexus / MENA Fintech Association | no domain match |
| DIR-eb5964aa5510c18bdb924b425f6e2cfc | Banco Central de la República Argentina | review identity |
| DIR-ee3e2281b9998d7ef8f36c5307db3f7d | Asociación Española de FinTech e InsurTech (AEFI) | no domain match |
| DIR-f28a2fb9792b486b22c27f7c42b7779e | Central Bank of Ireland | review identity |
| DIR-f302a04120cc7791338e52962a296e72 | Financial Technology Association (FTA) | endpoint missing · [candidate](https://www.ftassociation.org/news-resources/press-releases/) |
| DIR-f5115a13d50be72344e801a5619bde2f | Norges Bank | review identity |
| DIR-f93aadd7f1e9216831a08fb7aec1fb74 | Thai FinTech Association | endpoint missing |
| DIR-fe926b858cfec01af2c17cd7ae84fbf0 | National Bank of Slovakia | review identity |
| GDELT-GLOBAL-001 | GDELT Project DOC 2.0 | no domain match |
| MA-MAC-ED-026 | Monetary Authority of Macao | no domain match |
| OP-NZL-PAYMENTSNZ-026 | Payments NZ | Eligible · SOURCE_TIMESTAMP_MISSING |
| OP-USA-TCH-026 | The Clearing House (RTP network operator) | Eligible · SUCCESS |
| REG-GBR-FCA-026 | Financial Conduct Authority (FCA) | Eligible · ARTICLE_FETCH_FAILED_HTTP_403 |
| REG-GBR-PSR-026 | Payment Systems Regulator (PSR) | Eligible · SUCCESS |
