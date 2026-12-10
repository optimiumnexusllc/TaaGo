# Traduction en bambara

Le fichier `bambara-a-traduire.csv` (ouvrable dans Excel) contient toutes les phrases des deux applications.

- **francais** : texte de référence.
- **bambara_actuel_a_verifier** : les quelques traductions provisoires déjà présentes dans l'app. Elles **n'ont pas été validées** par un locuteur natif.
- **bambara_valide** : colonne à remplir par le traducteur.

Conseils :
1. Confiez la traduction à un locuteur natif de Bamako, puis faites relire le texte par un second locuteur.
2. Testez les phrases auprès de 5 à 10 chauffeurs de moto-taxi : le vocabulaire courant compte plus que le bambara littéraire.
3. Pour les personnes qui lisent peu, prévoyez des messages vocaux enregistrés pour les étapes clés (« votre chauffeur est là », « prenez le selfie »).

Une fois la colonne remplie, reportez les valeurs dans `packages/taago_core/lib/src/i18n.dart` (section `'bm'`).
