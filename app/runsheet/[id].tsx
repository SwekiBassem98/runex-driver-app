import React, { useState, useEffect } from 'react';
import { feedback } from '@/services/feedback';
import {
  StyleSheet,
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Platform,
  Linking,
  Modal,
  TextInput,
  KeyboardAvoidingView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, typography, spacing, radii, shadows } from '@/theme';
import { Badge, BadgeStatus, PrimaryButton, SecondaryButton, ErrorBanner, SubZoneSheet } from '@/components';
import { runsheetsService } from '@/services/runsheets.service';
import { Parcel, ParcelStatus, ApiError, formatTND } from '@/types';
import { sousZonesDe } from '@/utils/zones';
import { MOTIFS_REPORT, MOTIFS_RETOUR } from '@/constants/motifs';
import type { CorrectionMotif } from '@/services/runsheets.service';

/**
 * Parcel Detail Screen
 * Route: /app/runsheet/[id].tsx (accessible via /runsheet/[id])
 *
 * Implements real parcel actions:
 * - deliverParcel ("Marquer comme livré")
 * - partialDelivery ("Livraison partielle") -> tests 403 permission handling
 * - postponeParcel ("Reporter") -> tests 403 permission handling
 * - returnParcel ("Retourner" with reason modal)
 */
/** Au-delà, le système retourne automatiquement le colis au dépôt. */
const MAX_TENTATIVES = 3;

export default function ParcelDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id, piece, count } = useLocalSearchParams<{
    id: string;
    piece?: string;
    count?: string;
  }>();
  // Pièce lue sur le bon de livraison (scan d'une étiquette « …-2 »).
  const scannedPiece = piece ? { number: Number(piece), count: Number(count) || undefined } : null;

  const [parcel, setParcel] = useState<Parcel | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  // Sous-zone choisie par le livreur (rangement de sa tournée).
  const [sousZoneVisible, setSousZoneVisible] = useState(false);
  const [sousZoneEnCours, setSousZoneEnCours] = useState(false);
  const [sousZoneErreur, setSousZoneErreur] = useState<string | null>(null);
  const [sousZonesTournee, setSousZonesTournee] = useState<{ nom: string; count: number }[]>([]);
  const ouvrirSousZone = () => {
    setSousZoneErreur(null);
    setSousZoneVisible(true);
    runsheetsService
      .getActiveRunsheet()
      .then((r) => setSousZonesTournee(sousZonesDe(r.parcels)))
      .catch(() => setSousZonesTournee([]));
  };
  const enregistrerSousZone = async (valeur: string | null) => {
    if (!parcel) return;
    setSousZoneEnCours(true);
    setSousZoneErreur(null);
    try {
      setParcel(await runsheetsService.setSubZone(parcel.id, valeur));
      setSousZoneVisible(false);
    } catch (e) {
      setSousZoneErreur(e instanceof Error ? e.message : 'Sous-zone impossible à enregistrer.');
    } finally {
      setSousZoneEnCours(false);
    }
  };

  // Corriger un geste : erreur du livreur, ou client qui veut finalement son colis.
  const [correction, setCorrection] = useState<CorrectionMotif | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionInfo, setCorrectionInfo] = useState<string | null>(null);
  const confirmerCorrection = async () => {
    if (!parcel || !correction) return;
    const motif = correction;
    setActionLoading('correct');
    setError(null);
    setCorrection(null);
    try {
      const corrige = await runsheetsService.correctAction(parcel.id, motif, correctionNote.trim() || undefined);
      setParcel(corrige);
      setCorrectionNote('');
      setCorrectionInfo(
        motif === 'CLIENT'
          ? 'Colis remis en livraison : livrez-le au client.'
          : 'Action annulée : choisissez le bon geste pour ce colis.'
      );
      feedback.success();
    } catch (err: unknown) {
      feedback.error();
      setError(err as ApiError);
    } finally {
      setActionLoading(null);
    }
  };

  // Modals for actions
  const [returnModalVisible, setReturnModalVisible] = useState(false);
  const [returnReason, setReturnReason] = useState<string>(MOTIFS_RETOUR[0]);
  const [returnNote, setReturnNote] = useState('');

  const [postponeModalVisible, setPostponeModalVisible] = useState(false);
  const [postponeReason, setPostponeReason] = useState<string>(MOTIFS_REPORT[0]);
  const [postponeNote, setPostponeNote] = useState('');

  const [partialModalVisible, setPartialModalVisible] = useState(false);
  const [partialQuantity, setPartialQuantity] = useState('1');
  const [partialAmount, setPartialAmount] = useState('');
  const [partialReason, setPartialReason] = useState('Articles partiels acceptés');

  useEffect(() => {
    let isMounted = true;
    if (!id) return;

    runsheetsService
      .getParcelById(id)
      .then((data) => {
        if (isMounted) {
          setParcel(data);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (isMounted) setError(err as ApiError);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [id]);

  const handleCall = () => {
    if (!parcel?.clientPhone) return;
    const cleanPhone = parcel.clientPhone.replace(/\s+/g, '');
    Linking.openURL(`tel:${cleanPhone}`);
  };

  // Confirmation avant d'enregistrer : un appui involontaire encaisserait
  // le colis et le sortirait de la tournée.
  const handleDeliver = () => {
    if (!parcel || actionLoading) return;
    if (Platform.OS === 'web') {
      void doDeliver();
      return;
    }
    Alert.alert(
      'Confirmer la livraison',
      `Colis ${parcel.code} remis à ${parcel.clientName}.\nMontant encaissé : ${formatTND(parcel.codAmount || 0)}`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Confirmer', onPress: () => void doDeliver() },
      ]
    );
  };

  const doDeliver = async () => {
    if (!parcel) return;
    setActionLoading('deliver');
    setError(null);
    try {
      await runsheetsService.deliverParcel(parcel.id, {
        notes: 'Livraison confirmée par le livreur',
      });
      // Pop back after successful delivery
      feedback.complete();
      router.back();
    } catch (err: unknown) {
      feedback.error();
      setError(err as ApiError);
    } finally {
      setActionLoading(null);
    }
  };

  const handleConfirmReturn = async () => {
    if (!parcel || !returnReason.trim()) return;
    setActionLoading('return');
    setError(null);
    setReturnModalVisible(false);
    try {
      await runsheetsService.returnParcel(parcel.id, {
        reason: returnReason.trim(),
        // Note libre du livreur, lue par l'exploitation et l'expéditeur.
        ...(returnNote.trim() ? { notes: returnNote.trim() } : {}),
      });
      setReturnNote('');
      feedback.remove();
      router.back();
    } catch (err: unknown) {
      feedback.error();
      setError(err as ApiError);
    } finally {
      setActionLoading(null);
    }
  };

  const handleConfirmPostpone = async () => {
    if (!parcel || !postponeReason.trim()) return;
    setActionLoading('postpone');
    setError(null);
    setPostponeModalVisible(false);
    try {
      // Nouvelle tentative : demain (jour de Tunis).
      const demain = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(
        new Date(Date.now() + 24 * 3600 * 1000)
      );
      const resultat = await runsheetsService.postponeParcel(parcel.id, {
        reason: postponeReason.trim(),
        nextDeliveryDate: demain,
        ...(postponeNote.trim() ? { notes: postponeNote.trim() } : {}),
      });
      setPostponeNote('');
      feedback.success();
      if (resultat?.status === 'returned') {
        // 3e tentative sans livraison : le système a retourné le colis.
        Alert.alert(
          'Retour automatique',
          `${MAX_TENTATIVES} tentatives sans livraison : le colis passe en retour. Rapportez-le au dépôt.`
        );
      }
      router.back();
    } catch (err: unknown) {
      feedback.error();
      setError(err as ApiError);
    } finally {
      setActionLoading(null);
    }
  };

  const handleConfirmPartial = async () => {
    if (!parcel) return;
    setActionLoading('partial');
    setError(null);
    setPartialModalVisible(false);
    try {
      await runsheetsService.partialDelivery(parcel.id, {
        deliveredQuantity: parseInt(partialQuantity, 10) || 1,
        amountCollected: Number(partialAmount.replace(',', '.')) || 0,
        reason: partialReason.trim(),
      });
      feedback.success();
      router.back();
    } catch (err: unknown) {
      feedback.error();
      setError(err as ApiError);
    } finally {
      setActionLoading(null);
    }
  };

  const getStatusBadge = (status: ParcelStatus): { label: string; badgeStatus: BadgeStatus } => {
    switch (status) {
      case 'delivered':
        return { label: 'Livré', badgeStatus: 'delivered' };
      case 'in_transit':
      case 'assigned':
      case 'pending':
        return { label: 'En livraison', badgeStatus: 'inDelivery' };
      case 'postponed':
        return { label: 'Reporté', badgeStatus: 'postponed' };
      case 'returned':
      case 'cancelled':
        return { label: 'Retour', badgeStatus: 'returned' };
      case 'partially_delivered':
        return { label: 'Partiel', badgeStatus: 'warning' };
      case 'exchanged':
        return { label: 'Relancé', badgeStatus: 'neutral' };
      default:
        return { label: status, badgeStatus: 'info' };
    }
  };

  const is403 = error?.status === 403;
  // Actions de livraison : seulement sur un colis qui attend encore le livreur.
  const actionable = !!parcel && (parcel.status === 'in_transit' || parcel.status === 'postponed');
  // Gestes corrigeables tant que la tournée n'est pas rentrée au dépôt (le serveur vérifie).
  const livreParErreurPossible =
    !!parcel && (parcel.status === 'delivered' || parcel.status === 'partially_delivered' || parcel.status === 'exchanged');
  const retourne = !!parcel && parcel.status === 'returned' && parcel.backendStatus === 'RETOUR_DEPOT';
  const reporte = !!parcel && parcel.status === 'postponed';

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      {/* Top Header */}
      <View style={[styles.headerContainer, { paddingTop: Math.max(insets.top + spacing.xs, 16) }]}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.back()}
            style={styles.backButton}
          >
            <Ionicons name="arrow-back" size={24} color={colors.text.inverse} />
          </TouchableOpacity>

          <View style={styles.headerTitleGroup}>
            <Text style={styles.headerTitle}>{parcel?.code || 'Détails du colis'}</Text>
            {parcel?.zoneName && <Text style={styles.headerSubtitle}>{parcel.zoneName}</Text>}
          </View>

          {parcel && (
            <Badge
              label={getStatusBadge(parcel.status).label}
              status={getStatusBadge(parcel.status).badgeStatus}
              dot
              size="sm"
            />
          )}
        </View>
      </View>

      {/* Main Content */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.loadingText}>Chargement du colis...</Text>
          </View>
        ) : !parcel ? (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>Colis introuvable</Text>
            <SecondaryButton title="Retour" onPress={() => router.back()} fullWidth={false} />
          </View>
        ) : (
          <>
            {/* Error Banner: handles 403 permission refusal vs network failure */}
            {error && (
              <ErrorBanner
                type={is403 ? 'permission' : 'network'}
                code={error.code || `${error.status || 'ERR'}`}
                title={is403 ? 'Autorisation requise' : 'Erreur'}
                message={
                  error.message ||
                  (is403
                    ? 'Cette action nécessite une autorisation supplémentaire — contactez votre gestionnaire.'
                    : 'Une erreur est survenue lors du traitement.')
                }
                onDismiss={() => setError(null)}
                style={styles.errorBanner}
              />
            )}

            {/* Pièce scannée + identité du colis (bon de livraison) */}
            {(scannedPiece || parcel.trackingNumber) && (
              <View style={styles.card}>
                {scannedPiece && (
                  <View style={styles.pieceBanner} testID="piece-banner">
                    <Ionicons name="cube-outline" size={18} color={colors.text.inverse} />
                    <Text style={styles.pieceBannerText}>
                      Pièce {scannedPiece.number}
                      {scannedPiece.count ? ` / ${scannedPiece.count}` : ''} scannée
                    </Text>
                  </View>
                )}
                {parcel.trackingNumber && (
                  <Text style={styles.factLine}>
                    N° {parcel.trackingNumber}
                    {parcel.pieceCount ? ` · ${parcel.pieceCount} pièce(s)` : ''}
                  </Text>
                )}
                {parcel.backendStatusLabel && (
                  <Text style={styles.factMuted}>Statut : {parcel.backendStatusLabel}</Text>
                )}
                {actionable && (parcel.attempts ?? 0) > 0 && (
                  <Text
                    style={[
                      styles.factMuted,
                      (parcel.attempts ?? 0) >= MAX_TENTATIVES - 1 && styles.attemptWarning,
                    ]}
                    testID="tentatives"
                  >
                    Tentatives : {parcel.attempts} / {MAX_TENTATIVES}
                    {(parcel.attempts ?? 0) >= MAX_TENTATIVES - 1 ? ' — dernière tentative' : ''}
                  </Text>
                )}
                {parcel.shipperName && (
                  <Text style={styles.factMuted}>Expéditeur : {parcel.shipperName}</Text>
                )}
                {parcel.contentSummary && (
                  <Text style={styles.factMuted}>Contenu : {parcel.contentSummary}</Text>
                )}
                <TouchableOpacity
                  testID="sous-zone-colis"
                  activeOpacity={0.8}
                  onPress={ouvrirSousZone}
                  style={styles.sousZoneRow}
                >
                  <Ionicons name="pricetag-outline" size={16} color={colors.primary} />
                  <Text style={styles.sousZoneLabel} numberOfLines={1}>
                    {parcel.subZone ? `Sous-zone : ${parcel.subZone}` : 'Ranger dans une sous-zone'}
                  </Text>
                  <Text style={styles.sousZoneAction}>{parcel.subZone ? 'Modifier' : 'Ajouter'}</Text>
                </TouchableOpacity>
                {(parcel.isFragile || parcel.allowOpen) && (
                  <View style={styles.flagsRow}>
                    {parcel.isFragile && <Badge label="FRAGILE" status="warning" size="sm" />}
                    {parcel.allowOpen && (
                      <Badge label="Ouverture autorisée" status="info" size="sm" />
                    )}
                  </View>
                )}
              </View>
            )}

            {/* Client Information Card */}
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardSectionTitle}>Destinataire</Text>
                {parcel.sequenceOrder && (
                  <View style={styles.seqPill}>
                    <Text style={styles.seqPillText}>Ordre #{parcel.sequenceOrder}</Text>
                  </View>
                )}
              </View>

              <Text style={styles.clientName}>{parcel.clientName}</Text>

              <View style={styles.infoRow}>
                <View style={styles.iconCircle}>
                  <Ionicons name="call" size={16} color={colors.primary} />
                </View>
                <Text style={styles.infoText}>{parcel.clientPhone}</Text>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handleCall}
                  style={styles.callBadgeBtn}
                >
                  <Ionicons name="call" size={14} color={colors.text.inverse} />
                  <Text style={styles.callBadgeText}>Appeler</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.infoRow}>
                <View style={styles.iconCircle}>
                  <Ionicons name="location" size={16} color={colors.primary} />
                </View>
                <Text style={[styles.infoText, { flex: 1 }]}>{parcel.address}</Text>
              </View>

              {parcel.notes && (
                <View style={styles.notesBox}>
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color={colors.text.secondary}
                  />
                  <Text style={styles.notesText}>{parcel.notes}</Text>
                </View>
              )}
            </View>

            {/* Payment & Amount Card */}
            <View style={styles.card}>
              <Text style={styles.cardSectionTitle}>Paiement à la livraison</Text>
              <View style={styles.codRow}>
                <View>
                  <Text style={styles.codLabel}>Montant à encaisser (COD)</Text>
                  <Text style={styles.codAmount}>{formatTND(parcel.codAmount || 0)}</Text>
                </View>
                <View style={styles.cashModeBadge}>
                  <Ionicons name="cash-outline" size={16} color={colors.cash.green} />
                  <Text style={styles.cashModeText}>Espèces</Text>
                </View>
              </View>
            </View>

            {!!correctionInfo && (
              <View style={[styles.card, styles.correctionInfo]} testID="correction-info">
                <Ionicons name="checkmark-circle" size={18} color={colors.cash.green} />
                <Text style={styles.correctionInfoText}>{correctionInfo}</Text>
              </View>
            )}

            {/* Action Buttons Section */}
            {!actionable ? (
              <View style={styles.card}>
                <Text style={styles.factMuted}>
                  Aucune action de livraison : ce colis est «{' '}
                  {parcel.backendStatusLabel ?? getStatusBadge(parcel.status).label} ».
                </Text>
                {(livreParErreurPossible || retourne) && (
                  <View style={styles.correctionBox}>
                    <Text style={styles.correctionTitle}>Corriger</Text>
                    {retourne && (
                      <PrimaryButton
                        testID="relivrer"
                        title="Le client veut son colis : le livrer"
                        iconName="bicycle-outline"
                        loading={actionLoading === 'correct'}
                        onPress={() => setCorrection('CLIENT')}
                        style={styles.actionBtn}
                      />
                    )}
                    <SecondaryButton
                      testID="corriger-erreur"
                      title={livreParErreurPossible ? 'Annuler « Livré » (erreur)' : 'Annuler le retour (erreur)'}
                      iconName="arrow-undo-outline"
                      variant="outline"
                      loading={actionLoading === 'correct'}
                      onPress={() => setCorrection('ERREUR')}
                      style={styles.actionBtn}
                    />
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.actionsSection}>
                <Text style={styles.actionsTitle}>Actions de Livraison</Text>

                {/* 1. Marquer comme livré */}
                <PrimaryButton
                  title="Marquer comme livré"
                  iconName="checkmark-circle-outline"
                  loading={actionLoading === 'deliver'}
                  onPress={handleDeliver}
                  style={styles.actionBtn}
                />

                {/* 2. Livraison partielle */}
                <SecondaryButton
                  title="Livraison partielle"
                  iconName="pie-chart-outline"
                  variant="outline"
                  loading={actionLoading === 'partial'}
                  onPress={() => setPartialModalVisible(true)}
                  style={styles.actionBtn}
                />

                {/* 3. Reporter */}
                <SecondaryButton
                  title="Reporter la livraison"
                  iconName="calendar-outline"
                  variant="outline"
                  loading={actionLoading === 'postpone'}
                  onPress={() => setPostponeModalVisible(true)}
                  style={styles.actionBtn}
                />

                {/* Reporté dans cette tournée par erreur : effacer le report. */}
                {reporte && (
                  <SecondaryButton
                    testID="corriger-erreur"
                    title="Annuler le report (erreur)"
                    iconName="arrow-undo-outline"
                    variant="outline"
                    loading={actionLoading === 'correct'}
                    onPress={() => setCorrection('ERREUR')}
                    style={styles.actionBtn}
                  />
                )}

                {/* 4. Retourner */}
                <SecondaryButton
                  title="Retourner le colis"
                  iconName="arrow-undo-outline"
                  variant="dark"
                  loading={actionLoading === 'return'}
                  onPress={() => setReturnModalVisible(true)}
                  style={styles.actionBtn}
                />
              </View>
            )}
          </>
        )}
      </ScrollView>

      <SubZoneSheet
        visible={sousZoneVisible}
        count={1}
        current={parcel?.subZone ?? null}
        existing={sousZonesTournee}
        saving={sousZoneEnCours}
        error={sousZoneErreur}
        onClose={() => setSousZoneVisible(false)}
        onSave={(v) => void enregistrerSousZone(v)}
      />

      {/* ========================================================= */}
      {/* MODAL: Corriger un geste */}
      {/* ========================================================= */}
      <Modal visible={correction !== null} transparent animationType="slide" onRequestClose={() => setCorrection(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard} testID="modal-correction">
            <Text style={styles.modalTitle}>
              {correction === 'CLIENT' ? 'Livrer finalement ce colis ?' : 'Annuler ce geste ?'}
            </Text>
            <Text style={styles.modalSubtitle}>
              {correction === 'CLIENT'
                ? 'Le client a rappelé et veut son colis. Il repasse « En livraison » dans votre tournée ; le retour reste dans l’historique.'
                : livreParErreurPossible
                  ? `« Livré » sera annulé : le montant encaissé (${formatTND(parcel?.collectedAmount ?? parcel?.codAmount ?? 0)}) est retiré de votre caisse et le colis repasse « En livraison ».`
                  : 'Le geste fait par erreur est effacé (avec sa tentative) et le colis repasse « En livraison ».'}
            </Text>
            <TextInput
              testID="correction-note"
              style={styles.correctionInput}
              value={correctionNote}
              onChangeText={setCorrectionNote}
              placeholder="Commentaire (facultatif)"
              placeholderTextColor={colors.text.muted}
              maxLength={300}
            />
            <View style={styles.modalActionsRow}>
              <SecondaryButton title="Fermer" variant="outline" onPress={() => setCorrection(null)} fullWidth={false} style={{ flex: 1 }} />
              <PrimaryButton
                testID="confirmer-correction"
                title="Confirmer"
                onPress={() => void confirmerCorrection()}
                fullWidth={false}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================= */}
      {/* MODAL: Retourner le colis (Demande un motif) */}
      {/* ========================================================= */}
      <Modal
        visible={returnModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setReturnModalVisible(false)}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Motif de Retour</Text>
              <TouchableOpacity activeOpacity={0.75} onPress={() => setReturnModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.text.secondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              Choisissez le motif du retour :
            </Text>

            {/* Motifs de retour (liste RUNEX) */}
            <ScrollView style={styles.reasonList} keyboardShouldPersistTaps="handled">
            {MOTIFS_RETOUR.map((reason) => (
              <TouchableOpacity
                key={reason}
                testID={`motif-retour-${reason}`}
                activeOpacity={0.8}
                onPress={() => setReturnReason(reason)}
                style={[
                  styles.reasonOption,
                  returnReason === reason && styles.reasonOptionSelected,
                ]}
              >
                <Ionicons
                  name={returnReason === reason ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={returnReason === reason ? colors.primary : colors.text.secondary}
                />
                <Text
                  style={[styles.reasonText, returnReason === reason && styles.reasonTextSelected]}
                >
                  {reason}
                </Text>
              </TouchableOpacity>
            ))}
            </ScrollView>

            <TextInput
              testID="note-retour"
              style={styles.modalInput}
              placeholder="Note pour l'expéditeur (facultatif)"
              placeholderTextColor={colors.text.muted}
              value={returnNote}
              onChangeText={setReturnNote}
              maxLength={300}
            />

            <View style={styles.modalActionsRow}>
              <SecondaryButton
                title="Annuler"
                onPress={() => setReturnModalVisible(false)}
                fullWidth={false}
                size="sm"
              />
              <PrimaryButton
                title="Confirmer le retour"
                onPress={handleConfirmReturn}
                fullWidth={false}
                size="sm"
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ========================================================= */}
      {/* MODAL: Reporter le colis */}
      {/* ========================================================= */}
      <Modal
        visible={postponeModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPostponeModalVisible(false)}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Reporter la livraison</Text>
              <TouchableOpacity activeOpacity={0.75} onPress={() => setPostponeModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.text.secondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              Choisissez le motif du report :
            </Text>
            {(parcel?.attempts ?? 0) >= MAX_TENTATIVES - 1 && (
              <View style={styles.lastAttemptBox} testID="derniere-tentative">
                <Ionicons name="warning-outline" size={18} color={colors.warning} />
                <Text style={styles.lastAttemptText}>
                  Dernière tentative : ce report retournera automatiquement le colis au dépôt.
                </Text>
              </View>
            )}

            <ScrollView style={styles.reasonList} keyboardShouldPersistTaps="handled">
            {MOTIFS_REPORT.map(
              (r) => (
                <TouchableOpacity
                  key={r}
                  testID={`motif-report-${r}`}
                  activeOpacity={0.8}
                  onPress={() => setPostponeReason(r)}
                  style={[styles.reasonOption, postponeReason === r && styles.reasonOptionSelected]}
                >
                  <Ionicons
                    name={postponeReason === r ? 'radio-button-on' : 'radio-button-off'}
                    size={18}
                    color={postponeReason === r ? colors.primary : colors.text.secondary}
                  />
                  <Text
                    style={[styles.reasonText, postponeReason === r && styles.reasonTextSelected]}
                  >
                    {r}
                  </Text>
                </TouchableOpacity>
              )
            )}
            </ScrollView>

            <TextInput
              testID="note-report"
              style={styles.modalInput}
              placeholder="Note pour l'expéditeur (facultatif)"
              placeholderTextColor={colors.text.muted}
              value={postponeNote}
              onChangeText={setPostponeNote}
              maxLength={300}
            />

            <View style={styles.modalActionsRow}>
              <SecondaryButton
                title="Annuler"
                onPress={() => setPostponeModalVisible(false)}
                fullWidth={false}
                size="sm"
              />
              <PrimaryButton
                title="Confirmer le report"
                onPress={handleConfirmPostpone}
                fullWidth={false}
                size="sm"
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ========================================================= */}
      {/* MODAL: Livraison partielle */}
      {/* ========================================================= */}
      <Modal
        visible={partialModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPartialModalVisible(false)}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Livraison partielle</Text>
              <TouchableOpacity activeOpacity={0.75} onPress={() => setPartialModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.text.secondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              Précisez le nombre d&apos;articles livrés et la justification :
            </Text>

            <View style={styles.partialInputGroup}>
              <Text style={styles.partialInputLabel}>Quantité livrée :</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="numeric"
                value={partialQuantity}
                onChangeText={setPartialQuantity}
              />
            </View>

            <View style={styles.partialInputGroup}>
              <Text style={styles.partialInputLabel}>Montant encaissé (TND) :</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="decimal-pad"
                placeholder="0.000"
                value={partialAmount}
                onChangeText={setPartialAmount}
              />
            </View>

            <View style={styles.partialInputGroup}>
              <Text style={styles.partialInputLabel}>Motif :</Text>
              <TextInput
                style={styles.modalInput}
                value={partialReason}
                onChangeText={setPartialReason}
              />
            </View>

            <View style={styles.modalActionsRow}>
              <SecondaryButton
                title="Annuler"
                onPress={() => setPartialModalVisible(false)}
                fullWidth={false}
                size="sm"
              />
              <PrimaryButton
                title="Confirmer"
                onPress={handleConfirmPartial}
                fullWidth={false}
                size="sm"
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  attemptWarning: {
    color: '#B45309',
    fontWeight: '700',
  },
  lastAttemptBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  lastAttemptText: {
    flex: 1,
    color: '#92400E',
    fontSize: 13,
  },
  pieceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  pieceBannerText: {
    ...typography.body,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  factLine: {
    ...typography.body,
    color: colors.text.primary,
    fontWeight: '700',
  },
  correctionBox: {
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  correctionTitle: {
    ...typography.caption,
    fontWeight: '800',
    color: colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  correctionInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  correctionInfoText: {
    ...typography.bodySmall,
    flex: 1,
    color: colors.text.primary,
    fontWeight: '600',
  },
  correctionInput: {
    ...typography.body,
    color: colors.text.primary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.button,
    paddingHorizontal: spacing.md,
    height: 46,
    marginTop: spacing.md,
  },
  sousZoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.button,
    borderWidth: 1,
    borderColor: 'rgba(227, 30, 43, 0.25)',
    backgroundColor: 'rgba(227, 30, 43, 0.04)',
  },
  sousZoneLabel: {
    ...typography.bodySmall,
    flex: 1,
    color: colors.text.primary,
    fontWeight: '600',
  },
  sousZoneAction: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '800',
  },
  factMuted: {
    ...typography.caption,
    color: colors.text.secondary,
    marginTop: 2,
  },
  flagsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background.body,
  },
  headerContainer: {
    backgroundColor: colors.background.header,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    ...shadows.header,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  headerTitleGroup: {
    flex: 1,
    marginHorizontal: spacing.md,
  },
  headerTitle: {
    ...typography.h3,
    color: colors.text.inverse,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  headerSubtitle: {
    ...typography.caption,
    color: 'rgba(255, 255, 255, 0.6)',
    marginTop: 2,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl * 2,
  },
  loadingContainer: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    ...typography.bodySmall,
    color: colors.text.secondary,
    marginTop: spacing.md,
  },
  errorContainer: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  errorText: {
    ...typography.h3,
    color: colors.status.danger,
    marginBottom: spacing.md,
  },
  errorBanner: {
    marginBottom: spacing.md,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.lg,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  cardSectionTitle: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  seqPill: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  seqPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text.secondary,
  },
  clientName: {
    ...typography.h2,
    color: colors.text.primary,
    fontWeight: '800',
    marginBottom: spacing.md,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(227, 30, 43, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  infoText: {
    ...typography.bodySmall,
    color: colors.text.primary,
    fontWeight: '500',
  },
  callBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.status.success,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radii.pill,
    marginLeft: 'auto',
    gap: 4,
  },
  callBadgeText: {
    color: colors.text.inverse,
    fontSize: 11,
    fontWeight: '700',
  },
  notesBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F9FAFB',
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginTop: spacing.xs,
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
  },
  notesText: {
    ...typography.caption,
    color: colors.text.secondary,
    flex: 1,
    lineHeight: 18,
  },
  codRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  codLabel: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  codAmount: {
    ...typography.display,
    fontSize: 26,
    lineHeight: 32,
    color: colors.status.success,
    fontWeight: '800',
    marginTop: 2,
  },
  cashModeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cash.cardBg,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.cash.cardBorder,
    gap: 6,
  },
  cashModeText: {
    color: colors.cash.green,
    fontWeight: '700',
    fontSize: 12,
  },
  actionsSection: {
    marginTop: spacing.sm,
    gap: spacing.sm,
  },
  actionsTitle: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: spacing.xs,
  },
  actionBtn: {
    marginBottom: spacing.xs,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '92%',
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.xl,
    ...shadows.floating,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  modalTitle: {
    ...typography.h3,
    color: colors.text.primary,
    fontWeight: '800',
  },
  modalSubtitle: {
    ...typography.bodySmall,
    color: colors.text.secondary,
    marginBottom: spacing.md,
  },
  /** Liste des motifs : défile sur un petit écran. */
  reasonList: { maxHeight: 340, flexGrow: 0 },
  reasonOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.xs,
    gap: spacing.sm,
  },
  reasonOptionSelected: {
    borderColor: colors.primary,
    backgroundColor: 'rgba(227, 30, 43, 0.04)',
  },
  reasonText: {
    ...typography.bodySmall,
    color: colors.text.primary,
    flex: 1,
  },
  reasonTextSelected: {
    fontWeight: '700',
    color: colors.primary,
  },
  modalInput: {
    backgroundColor: '#F9FAFB',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
    ...typography.bodySmall,
    color: colors.text.primary,
  },
  partialInputGroup: {
    marginBottom: spacing.xs,
  },
  partialInputLabel: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 4,
  },
  modalActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
});
