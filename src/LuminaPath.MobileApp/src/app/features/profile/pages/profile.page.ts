
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonRefresher,
  IonRefresherContent,
  IonSpinner,
} from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';
import { User } from 'src/app/core/auth/models/user.model';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { ProfileService, ProfileUpdate } from '../services/profile.service';

type FormState = 'idle' | 'saving' | 'success' | 'error';

@Component({
  selector: 'app-profile',
  templateUrl: './profile.page.html',
  styleUrls: ['./profile.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    IonButton,
    IonContent,
    IonIcon,
    IonRefresher,
    IonRefresherContent,
    IonSpinner
],
})
export class ProfilePage implements OnInit {
  private authService = inject(AuthService);
  private profileService = inject(ProfileService);
  private readonly cdr = inject(ChangeDetectorRef);

  user = new User();
  isLoading = true;
  state: FormState = 'idle';
  message = '';

  draft = {
    userName: '',
    email: '',
    age: 0,
    currentPassword: '',
  };

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(event?: CustomEvent): Promise<void> {
    if (event && (this.state === 'saving' || this.hasChanges)) {
      void (event.target as HTMLIonRefresherElement | null)?.complete();
      return;
    }
    this.isLoading = true;
    this.cdr.markForCheck();

    try {
      const info = await firstValueFrom(this.authService.getUserInfo());
      this.user = info;
      this.applyUserToDraft();
      if (this.state === 'error') {
        this.state = 'idle';
        this.message = '';
      }
    } catch {
      this.state = 'error';
      this.message = 'Could not load your profile.';
    } finally {
      this.isLoading = false;
      const target = event?.target as HTMLIonRefresherElement | undefined;
      target?.complete();
      this.cdr.markForCheck();
    }
  }

  get emailChanged(): boolean {
    return (this.draft.email ?? '') !== (this.user.email ?? '');
  }

  get hasChanges(): boolean {
    return (
      this.draft.userName !== (this.user.userName ?? '') ||
      this.draft.email !== (this.user.email ?? '') ||
      Number(this.draft.age) !== Number(this.user.age ?? 0)
    );
  }

  async save(): Promise<void> {
    if (this.isLoading || this.state === 'saving') return;
    if (!this.hasChanges) {
      this.state = 'idle';
      this.message = 'Nothing to update.';
      return;
    }

    if (this.emailChanged && !this.draft.currentPassword) {
      this.state = 'error';
      this.message = 'Confirm your current password to change email.';
      return;
    }

    const update: ProfileUpdate = {};
    if (this.draft.userName !== (this.user.userName ?? '')) {
      update.userName = this.draft.userName.trim();
    }
    if (this.emailChanged) {
      update.newEmail = this.draft.email.trim();
      update.oldPassword = this.draft.currentPassword;
    }
    if (Number(this.draft.age) !== Number(this.user.age ?? 0)) {
      update.age = Number(this.draft.age);
    }

    this.state = 'saving';
    this.message = '';
    this.cdr.markForCheck();

    try {
      await firstValueFrom(this.profileService.updateProfile(update));
      this.state = 'success';
      this.message = 'Profile saved.';
      this.draft.currentPassword = '';
      this.cdr.markForCheck();
      await this.refresh();
    } catch (error) {
      this.state = 'error';
      this.message = errorTextFrom(error) ?? 'Could not save profile.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  private applyUserToDraft(): void {
    this.draft = {
      userName: this.user.userName ?? '',
      email: this.user.email ?? '',
      age: Number(this.user.age ?? 0),
      currentPassword: '',
    };
  }
}

function errorTextFrom(error: unknown): string | null {
  const payload = (error as { error?: unknown })?.error;
  if (typeof payload === 'string') return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (typeof obj['detail'] === 'string') return obj['detail'] as string;
    if (typeof obj['title'] === 'string') return obj['title'] as string;
    if (typeof obj['message'] === 'string') return obj['message'] as string;
    const errors = obj['errors'];
    if (errors && typeof errors === 'object') {
      const messages: string[] = [];
      for (const value of Object.values(errors as Record<string, unknown>)) {
        if (Array.isArray(value)) messages.push(...value.map((v) => String(v)));
      }
      if (messages.length) return messages.join(' ');
    }
  }
  return null;
}
