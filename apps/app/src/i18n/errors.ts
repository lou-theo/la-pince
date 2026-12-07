import { MAX_TAG_TYPES, MAX_TAGS } from '@la-pince/core';

import type { ReduceError } from '../screens/reducePhoto.ts';
import type { CreateGroupError, EmojiError, GroupEditError, LoadError, NotificationError, PhotoError, TagError } from '../sync/client.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { m } from './paraglide/messages.js';

/** Message shown for each error code the app can meet; the switch is exhaustive, so that a new code cannot go untranslated. */
export function loadErrorMessage(error: LoadError): string {
  switch (error) {
    case 'group_not_found':
      return m.error_group_not_found();
    case 'network':
      return m.error_network();
    case 'unexpected':
      return m.error_unexpected();
  }
}

/** Message shown when a revision could not be queued. */
export function queueErrorMessage(error: QueueError): string {
  switch (error) {
    case 'unknown_member':
      return m.error_unknown_member();
    case 'not_stored':
      return m.error_not_stored();
  }
}

/** Message shown when a request about notifications failed. */
export function notificationErrorMessage(error: NotificationError): string {
  switch (error) {
    case 'notifications_disabled':
      return m.error_notifications_disabled();
    case 'too_many_subscriptions':
      return m.error_too_many_subscriptions();
    case 'invalid_request':
      return m.error_invalid_request();
    case 'subscription_not_found':
      return m.error_subscription_not_found();
    case 'group_not_found':
    case 'network':
    case 'unexpected':
      return loadErrorMessage(error);
  }
}

/** Message shown when the creation of a group failed, under its button, what was typed staying to try again. */
export function createGroupErrorMessage(error: CreateGroupError): string {
  switch (error) {
    case 'invalid_request':
      return m.error_edit_invalid();
    // Only after a second token drawn was in use too: a server that does not answer as it should.
    case 'token_in_use':
      return m.error_unexpected();
    case 'network':
    case 'unexpected':
      return loadErrorMessage(error);
  }
}

/** Message shown when an edit of the group failed, under the field, whose text stays to try again. */
export function editErrorMessage(error: GroupEditError): string {
  switch (error) {
    case 'member_name_taken':
      return m.error_member_name_taken();
    case 'too_many_members':
      return m.error_too_many_members();
    case 'member_not_found':
      return m.error_member_not_found();
    case 'settles_with_refused':
      return m.error_settles_with_refused();
    case 'invalid_request':
      return m.error_edit_invalid();
    case 'group_not_found':
    case 'network':
    case 'unexpected':
      return loadErrorMessage(error);
  }
}

/** Message shown when a change of photo failed, or when the phone could not make a photo of the picture chosen. */
export function photoErrorMessage(error: PhotoError | ReduceError): string {
  switch (error) {
    case 'photo_changed':
      return m.error_photo_changed();
    case 'photos_unavailable':
      return m.error_photos_unavailable();
    case 'photos_disabled':
      return m.error_photos_disabled();
    case 'invalid_request':
      return m.error_photo_invalid();
    case 'unreadable':
      return m.error_photo_unreadable();
    case 'not_encoded':
      return m.error_photo_not_encoded();
    case 'member_not_found':
      return m.error_member_not_found();
    case 'group_not_found':
    case 'network':
    case 'unexpected':
      return loadErrorMessage(error);
  }
}

/** Message shown when a change of an emoji of the group failed, or when the phone could not make an image of the picture chosen. */
export function emojiErrorMessage(error: EmojiError | ReduceError): string {
  switch (error) {
    case 'emoji_name_taken':
      return m.error_emoji_name_taken();
    case 'too_many_emoji':
      return m.error_too_many_emoji();
    case 'emoji_not_found':
      return m.error_emoji_not_found();
    case 'replacement_unavailable':
      return m.error_replacement_unavailable();
    case 'invalid_request':
      return m.error_emoji_invalid();
    case 'photos_unavailable':
      return m.error_emoji_unavailable();
    case 'photos_disabled':
      return m.error_emoji_disabled();
    case 'unreadable':
      return m.error_emoji_unreadable();
    case 'not_encoded':
      return m.error_emoji_not_encoded();
    case 'group_not_found':
    case 'network':
    case 'unexpected':
      return loadErrorMessage(error);
  }
}

/** Message shown when a change of the group's types of tag or tags failed, under the field or the command, what was typed staying to try again. */
export function tagErrorMessage(error: TagError): string {
  switch (error) {
    case 'tag_type_name_taken':
      return m.error_tag_type_name_taken();
    case 'tag_name_taken':
      return m.error_tag_name_taken();
    case 'tag_type_not_found':
      return m.error_tag_type_not_found();
    case 'tag_not_found':
      return m.error_tag_not_found();
    case 'tag_type_unavailable':
      return m.error_tag_type_unavailable();
    case 'too_many_tag_types':
      return m.error_too_many_tag_types({ count: String(MAX_TAG_TYPES) });
    case 'too_many_tags':
      return m.error_too_many_tags({ count: String(MAX_TAGS) });
    case 'invalid_request':
      return m.error_tag_invalid();
    case 'group_not_found':
    case 'network':
    case 'unexpected':
      return loadErrorMessage(error);
  }
}
