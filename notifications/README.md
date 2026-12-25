# Powiadomienia e-mail POZORANTSI (bez płatnego planu)

## Co się zmienia

- Administracja → Powiadomienia e-mail: oddzielny adres i przełącznik dla każdego profilu zespołu. Adresy nie trafiają do publicznego kodu ani do ustawień czytanych przez gości.
- Nowe utwory w Poczekalni są zapisywane atomowo z jednym dokumentem kolejki o tym samym ID. Edycja, przeniesienie do repertuaru i przywracanie kopii nie dodają wiadomości do kolejki.
- Skrypt Google Apps Script korzysta z uprawnień Google IAM i MailApp. Nie jest publicznym webhookiem. Nie ma klucza usługi, hasła SMTP, karty ani usługi Cloud Functions.
- Skrypt wysyła osobną wiadomość do każdego unikalnego aktywnego adresu; goście, zablokowani, wygasłe profile i wyłączone powiadomienia są pomijane. Autor również otrzyma mail, jeśli ma włączone powiadomienia.
- Wiadomość zawiera wykonawcę, tytuł, imię osoby dodającej, link YouTube i link bezpośrednio do utworu.
- Dane konfiguracji i kolejki są niezależne od eksportu/importu repertuaru.

## Weryfikacja przed wdrożeniem

Kod testowy: `node notifications/tests.js` z katalogu repozytorium. Testy są lokalne (mocki, bez wysyłania prawdziwych wiadomości). Reguły Firestore i faktyczne uprawnienia Google trzeba sprawdzić w konsoli przed uruchomieniem produkcyjnym.

## Jednorazowe uruchomienie

1. Na koncie Google mającym uprawnienia odczytu i zapisu Firestore w projekcie **pozorantsi-song-base** (właściciel projektu lub właściwe uprawnienia IAM, np. Cloud Datastore User), otwórz https://script.google.com/ i utwórz nowy samodzielny projekt, nazwij go POZORANTSI – powiadomienia. Nie publikuj go jako aplikacji internetowej ani nie udostępniaj publicznie.
2. Wklej zawartość `Code.gs` w miejsce domyślnego kodu. W ustawieniach projektu zaznacz wyświetlanie manifestu `appsscript.json` w edytorze, następnie wklej zawartość pliku `appsscript.json` z tego katalogu. Zapisz. W razie niestandardowego adresu GitHub Pages ustaw właściwość skryptu `POZORANTSI_APP_URL` z rzeczywistym adresem HTTPS aplikacji bez parametrów.
3. Uruchom funkcję `testConnection` z listy funkcji u góry edytora. Zaakceptuj uprawnienia własnego projektu Google tylko na koncie, które ma dostęp do Firebase. Jeśli pojawi się błąd HTTP 403, sprawdź IAM, zakresy manifestu i aktywność Firestore API. Oczekiwany komunikat: połączenie działa, liczba odbiorców i dostępny limit poczty. To sprawdza **odczyt**, nie zapis kolejki.
4. Uruchom `sendTestEmail` — wiadomość testowa trafi wyłącznie do właściciela skryptu, nie do zespołu. Sprawdź skrzynkę i Spam.
5. Przygotuj wdrożenie aplikacji: najpierw sprawdź, czy produkcyjne reguły Firestore odpowiadają poprzedniemu plikowi w repozytorium, a jeśli są różnice, zachowaj ich dodatkowe uprawnienia. W konsoli Firebase → Firestore Database → Rules opublikuj uzupełnione reguły z nowego `firestore.rules`. **Zrób to przed połączeniem PR z main**, aby nowy kod mógł zapisywać kolejkę. Następnie scal PR i poczekaj na publikację GitHub Pages. Odśwież aplikację na urządzeniach, również w PWA.
6. W aplikacji jako administrator otwórz Administracja → Powiadomienia e-mail. Na pierwszy test wpisz tylko własny adres i zaznacz odbieranie wiadomości; zapisz.
7. W edytorze Apps Script uruchom `enableNotifications`. Skrypt dostanie automatyczne zadanie co minutę, bez włączonego komputera. Starsze kolejki sprzed pierwszej aktywacji są pomijane.
8. Dodaj nowy, rozpoznawalny utwór testowy do Poczekalni. Sprawdź własną pocztę oraz oba linki, edycję i powrót do aplikacji po zalogowaniu. Dopiero po tym teście włącz adresy reszty zespołu. Usuń/przenieś testowy utwór standardowym mechanizmem.

## Eksploatacja i limity

Zwykłe konto Google: limit MailApp 100 odbiorców na dobę (według aktualnej dokumentacji). Skrypt ogranicza wysyłkę do 30 prób w jednym uruchomieniu, sprawdza pozostały limit i zostawia niewysłane wiadomości w kolejce. W czasie braku wpisów wykonuje tylko jedno zapytanie do Firestore na uruchomienie (ok. 1440 na dobę, przy limicie bezpłatnej bazy 50 tys. odczytów na dobę i niezależnym zużyciu samej aplikacji). Zegar Google może mieć opóźnienie.

Skrypt zachowuje stan wysyłki osobno dla każdego odbiorcy i blokuje nakładające się uruchomienia. MailApp nie daje klucza idempotencji ani potwierdzenia dostarczenia. Jeżeli wysyłka lub zapis jej wyniku zakończy się niejednoznacznie, konkretny adres otrzymuje stan `uncertain`, a kolejka po zakończeniu pozostałych wysyłek stan `review`: nie wysyłamy w ciemno duplikatu. Funkcja `reviewNotifications` pokazuje takie wpisy bez ujawniania adresów w logu. W razie przerwania przed samą wysyłką taka wiadomość może wymagać ręcznego sprawdzenia.

Jeżeli z jakiegoś powodu użytkownik ma wciąż starą wersję aplikacji, będzie mógł zapisać utwór, ale nie utworzy kolejki mailowej: odświeżenie aplikacji jest konieczne.

## Wyłączenie

Uruchom `disableNotifications` w Apps Script — usuwa tylko wyzwalacz wysyłki. Można również wyłączyć adresy w panelu. Ponowne uruchomienie wznawia kolejkę od pierwszej aktywacji. Nie usuwaj konfiguracji ani kolejki przez przywracanie repertuaru. Jeśli trzeba wycofać funkcję, najpierw wyłącz skrypt i przywróć poprzedni frontend, dopiero potem stare reguły.

## Dokumentacja Google

- https://developers.google.com/apps-script/guides/services/quotas
- https://developers.google.com/apps-script/reference/mail/mail-app
- https://firebase.google.com/docs/firestore/use-rest-api
- https://firebase.google.com/docs/firestore/quotas
