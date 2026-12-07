import { describe, expect, it } from 'vitest';

import {
  createGroupErrorMessage,
  editErrorMessage,
  emojiErrorMessage,
  notificationErrorMessage,
  photoErrorMessage,
  queueErrorMessage,
  tagErrorMessage,
} from './errors.ts';

describe('queueErrorMessage', () => {
  it('tells why a revision could not be queued', () => {
    expect(queueErrorMessage('unknown_member')).toBe("Un membre de cette opération n'est plus dans le groupe : recharge la page, puis réessaie.");
    expect(queueErrorMessage('not_stored')).toBe(
      "Ce téléphone n'a pas pu garder la saisie (stockage plein ou refusé) : libère de la place, puis réessaie.",
    );
  });
});

describe('notificationErrorMessage', () => {
  it('tells why a request about notifications failed, and the read errors as a read tells them', () => {
    expect(notificationErrorMessage('notifications_disabled')).toBe('Les notifications ne sont pas activées sur ce serveur.');
    expect(notificationErrorMessage('too_many_subscriptions')).toBe("Le groupe a atteint le nombre maximal d'appareils abonnés.");
    expect(notificationErrorMessage('invalid_request')).toBe('Le serveur refuse les notifications de ce navigateur.');
    expect(notificationErrorMessage('subscription_not_found')).toBe("Cet appareil n'est plus abonné : active à nouveau les notifications.");
    expect(notificationErrorMessage('network')).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
  });
});

describe('editErrorMessage', () => {
  it('tells why an edit of the group failed, and the read errors as a read tells them', () => {
    expect(editErrorMessage('member_name_taken')).toBe('Un autre membre du groupe porte déjà ce prénom.');
    expect(editErrorMessage('too_many_members')).toBe('Le groupe a atteint son nombre maximal de membres.');
    expect(editErrorMessage('member_not_found')).toBe("Ce membre n'est plus dans le groupe : recharge la page.");
    expect(editErrorMessage('invalid_request')).toBe("Le serveur refuse ce texte : vérifie qu'il n'est pas vide, puis réessaie.");
    expect(editErrorMessage('settles_with_refused')).toBe("Ce choix n'est plus possible : choisis quelqu'un d'autre.");
    expect(editErrorMessage('network')).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
  });
});

describe('createGroupErrorMessage', () => {
  it('tells why the creation of a group failed, a token in use twice as an answer outside the contract', () => {
    expect(createGroupErrorMessage('invalid_request')).toBe("Le serveur refuse ce texte : vérifie qu'il n'est pas vide, puis réessaie.");
    expect(createGroupErrorMessage('token_in_use')).toBe('Le serveur a répondu de façon inattendue : réessaie plus tard.');
    expect(createGroupErrorMessage('network')).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
  });
});

describe('photoErrorMessage', () => {
  it('tells why a change of photo failed or the picture could not become one, and the read errors as a read tells them', () => {
    expect(photoErrorMessage('photo_changed')).toBe('La photo a été changée entre-temps.');
    expect(photoErrorMessage('photos_unavailable')).toBe('Photo non enregistrée, réessaie plus tard.');
    expect(photoErrorMessage('photos_disabled')).toBe('Ce serveur ne garde pas de photos.');
    expect(photoErrorMessage('invalid_request')).toBe('Le serveur refuse cette photo : choisis-en une autre.');
    expect(photoErrorMessage('unreadable')).toBe('Format non pris en charge, choisis une autre photo.');
    expect(photoErrorMessage('not_encoded')).toBe("Ce navigateur n'a pas pu préparer la photo : choisis-en une autre.");
    expect(photoErrorMessage('member_not_found')).toBe("Ce membre n'est plus dans le groupe : recharge la page.");
    expect(photoErrorMessage('network')).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
  });
});

describe('emojiErrorMessage', () => {
  it('tells why a change of an emoji of the group failed or the picture could not become its image, and the read errors as a read tells them', () => {
    expect(emojiErrorMessage('emoji_name_taken')).toBe('Un autre emoji du groupe porte déjà ce nom.');
    expect(emojiErrorMessage('too_many_emoji')).toBe('Le groupe a déjà 200 emoji, le plus possible.');
    expect(emojiErrorMessage('emoji_not_found')).toBe("Cet emoji n'existe plus.");
    expect(emojiErrorMessage('replacement_unavailable')).toBe("L'emoji de remplacement n'existe plus : choisis-en un autre.");
    expect(emojiErrorMessage('invalid_request')).toBe('Le serveur refuse cet emoji : vérifie le nom ou choisis une autre image.');
    expect(emojiErrorMessage('photos_unavailable')).toBe('Emoji non enregistré, réessaie plus tard.');
    expect(emojiErrorMessage('photos_disabled')).toBe("Ce serveur ne garde pas d'images.");
    expect(emojiErrorMessage('unreadable')).toBe('Format non pris en charge, choisis une autre image.');
    expect(emojiErrorMessage('not_encoded')).toBe("Ce navigateur n'a pas pu préparer l'image : choisis-en une autre.");
    expect(emojiErrorMessage('network')).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
  });
});

describe('tagErrorMessage', () => {
  it('tells why a change of a type of tag or of a tag failed, the caps as the core sets them, and the read errors as a read tells them', () => {
    expect(tagErrorMessage('tag_type_name_taken')).toBe("Un autre type d'étiquette porte déjà ce nom.");
    expect(tagErrorMessage('tag_name_taken')).toBe('Une autre étiquette de ce type porte déjà ce nom, peut-être parmi les archivées.');
    expect(tagErrorMessage('tag_type_not_found')).toBe("Ce type d'étiquette n'existe plus.");
    expect(tagErrorMessage('tag_not_found')).toBe("Cette étiquette n'existe plus.");
    expect(tagErrorMessage('tag_type_unavailable')).toBe("Ce type d'étiquette vient d'être supprimé : l'étiquette n'a pas été créée.");
    expect(tagErrorMessage('too_many_tag_types')).toBe("Le groupe a déjà 10 types d'étiquettes, le plus possible.");
    expect(tagErrorMessage('too_many_tags')).toBe('Le groupe a déjà 500 étiquettes, le plus possible.');
    expect(tagErrorMessage('invalid_request')).toBe('Le serveur refuse ce texte : vérifie le nom et les mots-clés, puis réessaie.');
    expect(tagErrorMessage('network')).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
  });
});
